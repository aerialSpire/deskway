package proto_test

import (
	"encoding/json"
	"os"
	"testing"

	"deskway/internal/proto"
)

// AI sign-in matches their golden vectors.
func TestAISignaturesMatchTheVectors(t *testing.T) {
	b, err := os.ReadFile("../../proto/vectors.json")
	if err != nil {
		t.Fatal(err)
	}
	var all struct {
		Vectors []struct {
			Format string `json:"format"`
			Inputs struct {
				proto.BrowserKey
				TS int64 `json:"ts"`
			} `json:"inputs"`
			String string `json:"string"`
		} `json:"vectors"`
	}
	if err := json.Unmarshal(b, &all); err != nil {
		t.Fatal(err)
	}
	checked := 0
	for _, v := range all.Vectors {
		var got string
		switch v.Format {
		case "deskway-ai-login-v1":
			got = proto.AILogin(v.Inputs.Name, v.Inputs.TS)
		default:
			continue
		}
		if got != v.String {
			t.Errorf("%s: %q, want %q", v.Format, got, v.String)
		}
		checked++
	}
	if checked != 1 {
		t.Fatalf("checked %d AI signature vectors, want 1", checked)
	}
}
