package server

import (
	"bytes"
	"context"
	"crypto/aes"
	"crypto/cipher"
	"crypto/ecdh"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/hkdf"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"
)

// Web Push (RFC 8030) with VAPID (RFC 8292) and message encryption (RFC 8291): the standard way a
// browser that has closed the page still shows a notification. The message goes through the push
// service the browser chose; it sees only ciphertext and when it was sent (docs/security.md).

// PushSubscription is the one a browser gave when it turned notifications on with Deskway closed.
type PushSubscription struct {
	Endpoint string `json:"endpoint"`
	P256dh   string `json:"p256dh"` // base64url, the browser's P-256 public key
	Auth     string `json:"auth"`   // base64url, 16 bytes
	// Origin is the page's origin when it subscribed: the VAPID contact (sub) the push services ask for.
	Origin string `json:"origin"`
}

// Push services the server sends to: Chrome's, Safari's, Firefox's and Edge's. A subscription naming
// anything else is refused, so a page cannot make the server reach an address of its choosing.
var pushHosts = []string{"fcm.googleapis.com", "updates.push.services.mozilla.com", ".push.apple.com", ".notify.windows.com"}

var b64 = base64.RawURLEncoding

// valid checks the subscription before it is stored.
func (p PushSubscription) valid() bool {
	u, err := url.Parse(p.Endpoint)
	if err != nil || u.Scheme != "https" || u.User != nil || u.Port() != "" || len(p.Endpoint) > 2048 {
		return false
	}
	host := strings.ToLower(u.Hostname())
	known := false
	for _, name := range pushHosts {
		known = known || host == name || strings.HasPrefix(name, ".") && strings.HasSuffix(host, name)
	}
	key, err1 := b64.DecodeString(p.P256dh)
	auth, err2 := b64.DecodeString(p.Auth)
	origin, err3 := url.Parse(p.Origin)
	return known && err1 == nil && err2 == nil && err3 == nil && len(auth) == 16 && validPublicKey(key) &&
		(origin.Scheme == "https" || origin.Scheme == "http") && origin.Host != "" && origin.Path == "" && len(p.Origin) <= 512
}

func validPublicKey(key []byte) bool {
	_, err := ecdh.P256().NewPublicKey(key)
	return err == nil
}

// vapidKey reads the server's VAPID key, made on first use and kept in the store.
func (s *Store) vapidKey() (*ecdsa.PrivateKey, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.PushKey != "" {
		raw, err := b64.DecodeString(s.PushKey)
		if err != nil {
			return nil, err
		}
		return ecdsa.ParseRawPrivateKey(elliptic.P256(), raw)
	}
	key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		return nil, err
	}
	raw, err := key.Bytes()
	if err != nil {
		return nil, err
	}
	if err := s.commitLocked(func() { s.PushKey = b64.EncodeToString(raw) }); err != nil {
		return nil, err
	}
	return key, nil
}

// vapidPublic is the key a page subscribes with (applicationServerKey).
func vapidPublic(key *ecdsa.PrivateKey) string {
	public, _ := key.PublicKey.Bytes()
	return b64.EncodeToString(public)
}

// vapidHeader signs the claim that this server sends to the endpoint's push service (ES256 JWT).
func vapidHeader(key *ecdsa.PrivateKey, endpoint, contact string, now time.Time) (string, error) {
	u, err := url.Parse(endpoint)
	if err != nil {
		return "", err
	}
	claims, _ := json.Marshal(map[string]any{"aud": u.Scheme + "://" + u.Host, "exp": now.Add(12 * time.Hour).Unix(), "sub": contact})
	signed := b64.EncodeToString([]byte(`{"typ":"JWT","alg":"ES256"}`)) + "." + b64.EncodeToString(claims)
	digest := sha256.Sum256([]byte(signed))
	r, sig, err := ecdsa.Sign(rand.Reader, key, digest[:])
	if err != nil {
		return "", err
	}
	raw := make([]byte, 64)
	r.FillBytes(raw[:32])
	sig.FillBytes(raw[32:])
	return "vapid t=" + signed + "." + b64.EncodeToString(raw) + ", k=" + vapidPublic(key), nil
}

// encryptPush seals the payload for one subscription (RFC 8291, aes128gcm, one record).
// sender and salt are fresh for every message; tests pass fixed ones.
func encryptPush(payload []byte, browserKey, authSecret []byte, sender *ecdh.PrivateKey, salt []byte) ([]byte, error) {
	browser, err := ecdh.P256().NewPublicKey(browserKey)
	if err != nil {
		return nil, err
	}
	shared, err := sender.ECDH(browser)
	if err != nil {
		return nil, err
	}
	senderPublic := sender.PublicKey().Bytes()
	info := append(append([]byte("WebPush: info\x00"), browserKey...), senderPublic...)
	ikm, err := hkdf.Key(sha256.New, shared, authSecret, string(info), 32)
	if err != nil {
		return nil, err
	}
	cek, err := hkdf.Key(sha256.New, ikm, salt, "Content-Encoding: aes128gcm\x00", 16)
	if err != nil {
		return nil, err
	}
	nonce, err := hkdf.Key(sha256.New, ikm, salt, "Content-Encoding: nonce\x00", 12)
	if err != nil {
		return nil, err
	}
	block, err := aes.NewCipher(cek)
	if err != nil {
		return nil, err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return nil, err
	}
	// The header: salt, record size, the sender's key as the key id; then the only, last record (0x02).
	header := make([]byte, 0, 16+4+1+len(senderPublic))
	header = append(header, salt...)
	header = binary.BigEndian.AppendUint32(header, 4096)
	header = append(header, byte(len(senderPublic)))
	header = append(header, senderPublic...)
	return gcm.Seal(header, nonce, append(payload, 2), nil), nil
}

// errGone: the push service no longer knows the subscription; it is dropped.
var errGone = errors.New("push subscription gone")

// pushClient sends to push services: no redirects, a short limit.
var pushClient = &http.Client{
	Timeout:       10 * time.Second,
	CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
}

// sendPush delivers one message. topic lets the push service replace an undelivered message on
// the same subject with a newer one.
func sendPush(ctx context.Context, key *ecdsa.PrivateKey, sub PushSubscription, payload []byte, topic string) error {
	browserKey, err := b64.DecodeString(sub.P256dh)
	if err != nil {
		return err
	}
	auth, err := b64.DecodeString(sub.Auth)
	if err != nil {
		return err
	}
	sender, err := ecdh.P256().GenerateKey(rand.Reader)
	if err != nil {
		return err
	}
	salt := make([]byte, 16)
	if _, err := rand.Read(salt); err != nil {
		return err
	}
	body, err := encryptPush(payload, browserKey, auth, sender, salt)
	if err != nil {
		return err
	}
	authorization, err := vapidHeader(key, sub.Endpoint, sub.Origin, time.Now())
	if err != nil {
		return err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, sub.Endpoint, bytes.NewReader(body))
	if err != nil {
		return err
	}
	req.Header.Set("Authorization", authorization)
	req.Header.Set("Content-Type", "application/octet-stream")
	req.Header.Set("Content-Encoding", "aes128gcm")
	req.Header.Set("TTL", "3600")
	req.Header.Set("Urgency", "high")
	req.Header.Set("Topic", topic)
	resp, err := pushClient.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 4096))
	switch {
	case resp.StatusCode == http.StatusNotFound || resp.StatusCode == http.StatusGone:
		return errGone
	case resp.StatusCode/100 != 2:
		return fmt.Errorf("push service answered %d", resp.StatusCode)
	}
	return nil
}

// pushTopic names a terminal for the Topic header: at most 32 characters of the URL-safe alphabet.
func pushTopic(device string, terminal uint64) string {
	sum := sha256.Sum256([]byte(device + ":" + strconv.FormatUint(terminal, 10)))
	return hex.EncodeToString(sum[:16])
}

// The store's side: one subscription per browser, gone with the browser.

func (s *Store) setPush(user, browser string, sub *PushSubscription) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	b := s.Browsers[browser]
	if b == nil || b.Owner != user {
		return errors.New("no such browser")
	}
	return s.commitLocked(func() { b.Push = sub })
}

func (s *Store) pushOf(browser string) *PushSubscription {
	s.mu.Lock()
	defer s.mu.Unlock()
	if b := s.Browsers[browser]; b != nil {
		return b.Push
	}
	return nil
}

func (s *Store) pushSubscriptions(owner string) map[string]PushSubscription {
	s.mu.Lock()
	defer s.mu.Unlock()
	out := map[string]PushSubscription{}
	for id, b := range s.Browsers {
		if b.Owner == owner && b.Push != nil && b.Role == "" {
			out[id] = *b.Push
		}
	}
	return out
}

// dropPush forgets a subscription the push service no longer knows, unless the browser has
// subscribed again meanwhile.
func (s *Store) dropPush(browser, endpoint string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	b := s.Browsers[browser]
	if b == nil || b.Push == nil || b.Push.Endpoint != endpoint {
		return nil
	}
	return s.commitLocked(func() { b.Push = nil })
}
