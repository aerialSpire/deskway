package proto

import (
	"crypto/ecdsa"
	"crypto/sha256"
	"crypto/x509"
	"encoding/base64"
	"encoding/binary"
	"fmt"
	"math/big"
)

// RoleAI identifies the AI client key and binds its six comparison digits.
const RoleAI = "ai"

// BrowserKey is the public key a device signs with, as the computers check it: a browser's, or
// an AI client's (Role "ai"). The server only stores it.
type BrowserKey struct {
	Cred string `json:"cred"` // credential id, base64url
	Alg  int64  `json:"alg"`
	Key  string `json:"key"` // SubjectPublicKeyInfo, base64
	Name string `json:"name"`
	Role string `json:"role,omitempty"` // RoleAI, or empty for a browser
}

// Valid reports whether the key is one computers can check, within the server's size limits.
func (k *BrowserKey) Valid() bool {
	return k != nil && k.Cred != "" && len(k.Cred) <= 1024 && (k.Alg == -7 || k.Alg == -257) && k.Key != "" && len(k.Key) <= 2048 && len(k.Name) <= 120 && (k.Role == "" || k.Role == RoleAI)
}

// Code is the six digits the device and the one approving it both show. Each side computes
// them from the key (and an AI client's role) without trusting the server.
func (k BrowserKey) Code() string {
	s := "deskway-code-v1\n" + k.Key
	if k.Role == RoleAI {
		s = "deskway-code-v2\n" + RoleAI + "\n" + k.Key
	}
	return sixDigits(s)
}

// sixDigits is the first four bytes of the text's SHA-256, big-endian, modulo 10^6, zero-padded.
func sixDigits(s string) string {
	h := sha256.Sum256([]byte(s))
	return fmt.Sprintf("%06d", binary.BigEndian.Uint32(h[:4])%1_000_000)
}

// AILogin is what an approved AI client signs to sign in again, without the account password:
// the account name it signs in as, and the time.
func AILogin(name string, ts int64) string {
	return fmt.Sprintf("deskway-ai-login-v1\n%s\n%d", name, ts)
}

// Verify checks sig on message as browsers and deskway sign: ECDSA P-256 with SHA-256 over the
// SHA-256 of the message, r||s, base64url.
func (k BrowserKey) Verify(message, sig string) bool {
	if k.Alg != -7 {
		return false
	}
	der, err := base64.StdEncoding.DecodeString(k.Key)
	if err != nil {
		return false
	}
	pub, err := x509.ParsePKIXPublicKey(der)
	ec, ok := pub.(*ecdsa.PublicKey)
	if err != nil || !ok {
		return false
	}
	raw, err := base64.RawURLEncoding.DecodeString(sig)
	if err != nil || len(raw) != 64 {
		return false
	}
	inner := sha256.Sum256([]byte(message))
	digest := sha256.Sum256(inner[:])
	return ecdsa.Verify(ec, digest[:], new(big.Int).SetBytes(raw[:32]), new(big.Int).SetBytes(raw[32:]))
}
