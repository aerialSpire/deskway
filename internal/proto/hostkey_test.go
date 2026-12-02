package proto

import (
	"encoding/json"
	"testing"

	spec "deskway/proto"
)

func TestHostKeyVectors(t *testing.T) {
	var v struct {
		Password      string
		Salt          string
		ServerID      string `json:"server_id"`
		Login         string
		HostRoot      string   `json:"host_root"`
		AIRoot        string   `json:"ai_root"`
		Rejected      []string `json:"rejected_passwords"`
		LongPasswords []struct {
			Password string
			Login    string
			HostRoot string `json:"host_root"`
			AIRoot   string `json:"ai_root"`
		} `json:"long_passwords"`
		Key        string
		Context    OfferContext
		Offer      string
		Answer     string
		OfferTag   string `json:"offer_tag"`
		AnswerTag  string `json:"answer_tag"`
		Rekey      KeyUpdate
		AISwitches []KeyUpdate `json:"ai_switches"`
		NextKey    string      `json:"next_key"`
	}
	data, err := spec.Files.ReadFile("host-key-vectors.json")
	if err != nil {
		t.Fatal(err)
	}
	if err = json.Unmarshal(data, &v); err != nil {
		t.Fatal(err)
	}
	salt, err := DecodeKey(v.Salt, 16)
	if err != nil {
		t.Fatal(err)
	}
	login, hostRoot, aiRoot, err := PasswordKeys(v.Password, salt, v.ServerID)
	if err != nil {
		t.Fatal(err)
	}
	for i, p := range v.Rejected {
		if _, _, _, err := PasswordKeys(p, salt, v.ServerID); err == nil {
			t.Errorf("accepted rejected password %d", i)
		}
	}
	for i, p := range v.LongPasswords {
		login, hostRoot, aiRoot, err := PasswordKeys(p.Password, salt, v.ServerID)
		if err != nil || EncodeKey(login) != p.Login || EncodeKey(hostRoot) != p.HostRoot || EncodeKey(aiRoot) != p.AIRoot {
			t.Errorf("long password %d does not match the vector", i)
		}
	}
	key := ComputerKey(hostRoot, v.Context.Account, v.Context.Host)
	for _, c := range []struct {
		name string
		got  []byte
		want string
	}{
		{"login", login, v.Login},
		{"host root", hostRoot, v.HostRoot},
		{"AI root", aiRoot, v.AIRoot},
		{"computer key", key, v.Key},
		{"offer", KeyMAC(key, v.Context.Offer(v.Offer)), v.OfferTag},
		{"answer", KeyMAC(key, v.Context.Answer(v.Offer, v.Answer)), v.AnswerTag},
	} {
		if EncodeKey(c.got) != c.want {
			t.Errorf("%s does not match the vector", c.name)
		}
	}
	for _, sw := range v.AISwitches {
		if got := EncodeKey(KeyMAC(key, sw.Transcript(v.Context.Account, v.Context.Host))); got != sw.MAC {
			t.Errorf("AI switch with resume %q: MAC %q, want %q", sw.Resume, got, sw.MAC)
		}
	}
	gcm, err := v.Rekey.RekeyCipher(key, v.Context.Account, v.Context.Host)
	if err != nil {
		t.Fatal(err)
	}
	nonce, err := DecodeKey(v.Rekey.Nonce, gcm.NonceSize())
	if err != nil {
		t.Fatal(err)
	}
	wrapped, err := DecodeKey(v.Rekey.Wrapped, 32+gcm.Overhead())
	if err != nil {
		t.Fatal(err)
	}
	next, err := gcm.Open(nil, nonce, wrapped, v.Rekey.Transcript(v.Context.Account, v.Context.Host))
	if err != nil || EncodeKey(next) != v.NextKey {
		t.Fatalf("rekey does not match the vector: %v", err)
	}
}
