package server

import (
	"archive/tar"
	"bytes"
	"compress/gzip"
	"crypto/sha256"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
)

const testServerPackage = "deskway-server-linux-amd64"

const testBundledClient = "deskway-linux-x64"

func serverReleaseArchive(t *testing.T, executable string, includeClients bool) []byte {
	t.Helper()
	var buf bytes.Buffer
	gz := gzip.NewWriter(&buf)
	tarball := tar.NewWriter(gz)
	files := map[string]string{"deskway-server": executable}
	if includeClients {
		files["clients/"+testBundledClient] = "new client"
	}
	for name, body := range files {
		if err := tarball.WriteHeader(&tar.Header{
			Name: testServerPackage + "/" + name, Mode: 0o755, Size: int64(len(body)),
		}); err != nil {
			t.Fatal(err)
		}
		if _, err := io.WriteString(tarball, body); err != nil {
			t.Fatal(err)
		}
	}
	if err := tarball.Close(); err != nil {
		t.Fatal(err)
	}
	if err := gz.Close(); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

type localReleaseTransport struct {
	server *httptest.Server
	urls   []string
}

func (t *localReleaseTransport) RoundTrip(req *http.Request) (*http.Response, error) {
	t.urls = append(t.urls, req.URL.String())
	local := req.Clone(req.Context())
	local.URL.Scheme = "http"
	local.URL.Host = strings.TrimPrefix(t.server.URL, "http://")
	return t.server.Client().Transport.RoundTrip(local)
}

func TestUpgradeExecutable(t *testing.T) {
	const oldBinary = "old executable"
	const newBinary = "new executable"
	const tag = "v2"
	const repo = "owner/project"
	const asset = testServerPackage + ".tar.gz"
	for _, tc := range []struct {
		name, target  string
		mismatch      bool
		missingBundle bool
		wantErr       string
	}{
		{name: "latest"},
		{name: "explicit tag", target: tag},
		{name: "checksum mismatch", target: tag, mismatch: true, wantErr: "SHA-256 mismatch"},
		{name: "missing bundle", target: tag, missingBundle: true, wantErr: "bundled AI clients"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			archive := serverReleaseArchive(t, newBinary, !tc.missingBundle)
			digest := sha256.Sum256(archive)
			if tc.mismatch {
				digest = sha256.Sum256([]byte("different archive"))
			}
			const latestPath = "/repos/" + repo + "/releases/latest"
			const releasePath = "/" + repo + "/releases/download/" + tag + "/"
			release := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				switch r.URL.Path {
				case latestPath:
					fmt.Fprintf(w, `{"tag_name":%q}`, tag)
				case releasePath + "SHA256SUMS":
					fmt.Fprintf(w, "%x  %s\n", digest, asset)
				case releasePath + asset:
					w.Write(archive)
				default:
					http.NotFound(w, r)
				}
			}))
			defer release.Close()
			transport := &localReleaseTransport{server: release}
			client := &http.Client{Transport: transport}
			dir := t.TempDir()
			path := filepath.Join(dir, "bin", "deskway-server")
			if err := os.Mkdir(filepath.Dir(path), 0o755); err != nil {
				t.Fatal(err)
			}
			clients := bundledClients(path)
			if err := os.MkdirAll(clients, 0o755); err != nil {
				t.Fatal(err)
			}
			oldClient := filepath.Join(clients, "old-client")
			if err := os.WriteFile(oldClient, []byte("old client"), 0o755); err != nil {
				t.Fatal(err)
			}
			if err := os.WriteFile(path, []byte(oldBinary), 0o755); err != nil {
				t.Fatal(err)
			}

			version, err := upgradeExecutable(t.Context(), client, path, repo, tc.target, testServerPackage)
			wantBinary := newBinary
			if tc.wantErr != "" {
				wantBinary = oldBinary
				if err == nil || !strings.Contains(err.Error(), tc.wantErr) {
					t.Fatalf("want %q, got %v", tc.wantErr, err)
				}
			} else if err != nil || version != tag {
				t.Fatalf("version %q, error %v", version, err)
			}
			if tc.wantErr != "" {
				if got, err := os.ReadFile(oldClient); err != nil || string(got) != "old client" {
					t.Fatalf("previous clients after failed upgrade: %q, %v", got, err)
				}
			} else {
				if _, err := os.Stat(oldClient); !errors.Is(err, os.ErrNotExist) {
					t.Fatalf("previous client set was not replaced: %v", err)
				}
				if got, err := os.ReadFile(filepath.Join(clients, testBundledClient)); err != nil || string(got) != "new client" {
					t.Fatalf("installed clients: %q, %v", got, err)
				}
			}

			const base = "https://github.com" + releasePath
			wantURLs := []string{base + "SHA256SUMS", base + asset}
			if tc.target == "" {
				wantURLs = append([]string{"https://api.github.com" + latestPath}, wantURLs...)
			}
			if !slices.Equal(transport.urls, wantURLs) {
				t.Fatalf("requests %v, want %v", transport.urls, wantURLs)
			}
			got, err := os.ReadFile(path)
			if err != nil || string(got) != wantBinary {
				t.Fatalf("executable %q, want %q, error %v", got, wantBinary, err)
			}
			if files, err := os.ReadDir(filepath.Dir(path)); err != nil || len(files) != 1 {
				t.Fatalf("executable directory has leftover files: %v, %v", files, err)
			}
		})
	}
}

func TestUpgradeRestoresBundleIfBinaryReplacementFails(t *testing.T) {
	dir := t.TempDir()
	binary := filepath.Join(dir, "deskway-server")
	clients := filepath.Join(dir, "clients")
	staged := filepath.Join(dir, "staged")
	for _, path := range []string{clients, staged} {
		if err := os.Mkdir(path, 0o755); err != nil {
			t.Fatal(err)
		}
	}
	oldClient := filepath.Join(clients, testBundledClient)
	for _, file := range []struct{ path, body string }{
		{binary, "old server"}, {oldClient, "old client"}, {filepath.Join(staged, testBundledClient), "new client"},
	} {
		if err := os.WriteFile(file.path, []byte(file.body), 0o755); err != nil {
			t.Fatal(err)
		}
	}
	if err := installServerRelease(binary, filepath.Join(dir, "missing-next-binary"), clients, staged); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("install error: %v", err)
	}
	if got, err := os.ReadFile(oldClient); err != nil || string(got) != "old client" {
		t.Fatalf("previous clients after failed swap: %q, %v", got, err)
	}
}

func TestUpgradeRefusesSourceBuild(t *testing.T) {
	if _, err := Upgrade(t.Context(), "v2"); !errors.Is(err, ErrUpgradeSourceBuild) {
		t.Fatalf("source build upgrade: %v", err)
	}
}
