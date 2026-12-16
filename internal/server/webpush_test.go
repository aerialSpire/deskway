package server

import (
	"crypto/ecdh"
	"crypto/ecdsa"
	"crypto/sha256"
	"encoding/json"
	"math/big"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// RFC 8291, Appendix A: the worked example, byte for byte.
func TestEncryptPushMatchesRFC8291(t *testing.T) {
	decode := func(s string) []byte {
		b, err := b64.DecodeString(s)
		if err != nil {
			t.Fatal(err)
		}
		return b
	}
	sender, err := ecdh.P256().NewPrivateKey(decode("yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw"))
	if err != nil {
		t.Fatal(err)
	}
	got, err := encryptPush([]byte("When I grow up, I want to be a watermelon"),
		decode("BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4"),
		decode("BTBZMqHH6r4Tts7J_aSIgg"), sender, decode("DGv6ra1nlYgDCS1FRnbzlw"))
	if err != nil {
		t.Fatal(err)
	}
	want := "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN"
	if b64.EncodeToString(got) != want {
		t.Fatalf("encrypted\n got %s\nwant %s", b64.EncodeToString(got), want)
	}
}

func TestVAPIDHeaderIsAValidES256Token(t *testing.T) {
	store, err := OpenStore(filepath.Join(t.TempDir(), "state.json"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { store.Close() })
	key, err := store.vapidKey()
	if err != nil {
		t.Fatal(err)
	}
	again, err := store.vapidKey()
	if err != nil || !key.Equal(again) {
		t.Fatal("the VAPID key changed between reads")
	}
	now := time.Unix(1_800_000_000, 0)
	header, err := vapidHeader(key, "https://fcm.googleapis.com/fcm/send/abc", "https://deskway.example", now)
	if err != nil {
		t.Fatal(err)
	}
	token, public, ok := strings.Cut(strings.TrimPrefix(header, "vapid t="), ", k=")
	if !ok || public != vapidPublic(key) {
		t.Fatalf("header %q", header)
	}
	parts := strings.Split(token, ".")
	if len(parts) != 3 {
		t.Fatalf("token %q", token)
	}
	var claims map[string]any
	raw, _ := b64.DecodeString(parts[1])
	if err := json.Unmarshal(raw, &claims); err != nil {
		t.Fatal(err)
	}
	if claims["aud"] != "https://fcm.googleapis.com" || claims["sub"] != "https://deskway.example" || claims["exp"] != float64(now.Add(12*time.Hour).Unix()) {
		t.Fatalf("claims %v", claims)
	}
	sig, _ := b64.DecodeString(parts[2])
	digest := sha256.Sum256([]byte(parts[0] + "." + parts[1]))
	r, s := new(big.Int).SetBytes(sig[:32]), new(big.Int).SetBytes(sig[32:])
	if len(sig) != 64 || !ecdsa.Verify(&key.PublicKey, digest[:], r, s) {
		t.Fatal("the signature does not verify")
	}
}

func TestPushSubscriptionsOnlyNamePushServices(t *testing.T) {
	key := "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4"
	auth := "BTBZMqHH6r4Tts7J_aSIgg"
	for endpoint, want := range map[string]bool{
		"https://fcm.googleapis.com/fcm/send/abc":                 true,
		"https://web.push.apple.com/QGuQyavXutnMH":                true,
		"https://updates.push.services.mozilla.com/wpush/v2/gAAA": true,
		"https://wns2-par02p.notify.windows.com/w/?token=BQYAAA":  true,
		"http://fcm.googleapis.com/fcm/send/abc":                  false,
		"https://fcm.googleapis.com:8443/fcm/send/abc":            false,
		"https://user@fcm.googleapis.com/x":                       false,
		"https://evilgoogleapis.com/x":                            false,
		"https://storage.googleapis.com/upload/x":                 false,
		"https://push.apple.com.example.net/x":                    false,
		"https://fcm.googleapis.com.example.net/x":                false,
		"https://127.0.0.1/x":                                     false,
		"https://intranet.local/x":                                false,
	} {
		sub := PushSubscription{Endpoint: endpoint, P256dh: key, Auth: auth, Origin: "https://deskway.example"}
		if sub.valid() != want {
			t.Errorf("%s: valid %v, want %v", endpoint, !want, want)
		}
	}
	good := PushSubscription{Endpoint: "https://fcm.googleapis.com/x", P256dh: key, Auth: auth, Origin: "https://deskway.example"}
	for name, change := range map[string]func(*PushSubscription){
		"short auth":  func(p *PushSubscription) { p.Auth = "AAAA" },
		"bad key":     func(p *PushSubscription) { p.P256dh = b64.EncodeToString(make([]byte, 65)) },
		"origin path": func(p *PushSubscription) { p.Origin = "https://deskway.example/x" },
		"no origin":   func(p *PushSubscription) { p.Origin = "" },
	} {
		sub := good
		change(&sub)
		if sub.valid() {
			t.Errorf("%s: accepted", name)
		}
	}
}
