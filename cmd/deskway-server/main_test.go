package main

import (
	"bytes"
	"encoding/base64"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"deskway/internal/server"
)

func TestAdminLinkIfNeeded(t *testing.T) {
	for _, tc := range []struct {
		name     string
		state    string
		wantLink bool
	}{
		{"admin has a password", `{"format":2,"devices":{},"browsers":{},"users":{"operator":{"name":"me","admin":true,"hash":"password-hash","salt":"test-salt","epoch":1}}}`, false},
		{"admin has no password", `{"format":2,"devices":{},"browsers":{},"users":{"operator":{"name":"me","admin":true}}}`, true},
		{"admin absent", `{"format":2,"devices":{},"browsers":{},"users":{"member":{"name":"friend","hash":"password-hash","salt":"test-salt","epoch":1}}}`, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			path := filepath.Join(t.TempDir(), "state.json")
			if err := os.WriteFile(path, []byte(tc.state), 0o600); err != nil {
				t.Fatal(err)
			}
			store, err := server.OpenStore(path)
			if err != nil {
				t.Fatal(err)
			}
			defer store.Close()

			const origin = "https://desk.example.net"
			var out bytes.Buffer
			if code := adminLinkCommand([]string{"-if-needed", "-data", path, "-url", origin}, &out); code != 0 {
				t.Fatalf("exit code = %d", code)
			}
			if !tc.wantLink {
				if out.Len() != 0 {
					t.Fatal("command printed a link for an admin with a password")
				}
				if _, err := os.Stat(path + ".links"); !os.IsNotExist(err) {
					t.Fatalf("expected no links file, stat returned %v", err)
				}
				return
			}
			code, hasPrefix := strings.CutPrefix(out.String(), origin+"/setup#c=")
			token, err := base64.RawURLEncoding.DecodeString(strings.TrimSuffix(code, "\n"))
			if !hasPrefix || err != nil || len(token) != 32 || !strings.HasSuffix(code, "\n") {
				t.Fatal("expected one setup link")
			}
		})
	}
}

func TestParseOptions(t *testing.T) {
	for _, tc := range []struct {
		name string
		args []string
		want string // the error, or "" when the flags are accepted
	}{
		{"defaults", nil, ""},
		{"public server", []string{"-domain", "example.com", "-public-ip", "203.0.113.1", "-remote-mcp"}, ""},
		{"local", []string{"-local", "-guide-listen", ":8081", "-local-name", "Desk", "-host-supervised"}, ""},
		{"stray argument", []string{"serve"}, errUsage.Error()},
		{"unknown flag", []string{"-nope"}, errUsage.Error()},
		{"local without guide", []string{"-local"}, "-local requires -guide-listen"},
		{"local with domain", []string{"-local", "-guide-listen", ":8081", "-domain", "example.com"}, "-local cannot be combined"},
		{"local with remote MCP", []string{"-local", "-guide-listen", ":8081", "-remote-mcp"}, "-local cannot be combined"},
		{"guide without local", []string{"-guide-listen", ":8081"}, "require -local"},
		{"name without local", []string{"-local-name", "Desk"}, "require -local"},
		{"supervised without local", []string{"-host-supervised"}, "require -local"},
		{"quotas", []string{"-max-hosts", "3", "-max-proxied", "0"}, ""},
		{"no computers", []string{"-max-hosts", "0"}, "-max-hosts must be at least 1"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			o, err := parseOptions(tc.args, &bytes.Buffer{})
			if tc.want == "" {
				if err != nil {
					t.Fatalf("parseOptions(%q) = %v", tc.args, err)
				}
				if o.dataPath != "deskway-data/state.json" || o.listen != "127.0.0.1:8080" {
					t.Fatalf("defaults lost: %+v", o)
				}
				return
			}
			if err == nil || !strings.Contains(err.Error(), tc.want) {
				t.Fatalf("parseOptions(%q) = %v, want %q", tc.args, err, tc.want)
			}
		})
	}
}
