package proto

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/hkdf"
	"crypto/hmac"
	"crypto/pbkdf2"
	"crypto/sha256"
	"encoding/base64"
	"encoding/binary"
	"errors"
	"strconv"

	"golang.org/x/text/unicode/norm"
)

const PasswordIterations = 600_000

var keyEncoding = base64.RawURLEncoding.Strict()

// DecodeKey accepts only the canonical, unpadded base64url form of a fixed-length value.
func DecodeKey(value string, size int) ([]byte, error) {
	decoded, err := keyEncoding.DecodeString(value)
	if err != nil || len(decoded) != size || keyEncoding.EncodeToString(decoded) != value {
		return nil, errors.New("invalid key encoding")
	}
	return decoded, nil
}

func EncodeKey(bytes []byte) string { return keyEncoding.EncodeToString(bytes) }

// Fields encodes each byte string with its own 32-bit big-endian byte length.
func Fields(fields ...string) []byte {
	var encoded []byte
	for _, field := range fields {
		encoded = binary.BigEndian.AppendUint32(encoded, uint32(len(field)))
		encoded = append(encoded, field...)
	}
	return encoded
}

func KeyMAC(key, message []byte) []byte {
	mac := hmac.New(sha256.New, key)
	mac.Write(message)
	return mac.Sum(nil)
}

func PasswordKeys(password string, salt []byte, serverID string) (login, hostRoot, aiRoot []byte) {
	master, err := pbkdf2.Key(sha256.New, norm.NFC.String(password), salt, PasswordIterations, 32)
	if err != nil {
		panic(err)
	}
	return deriveKey(master, "deskway-login-v1"+serverID),
		deriveKey(master, "deskway-host-v1"),
		deriveKey(master, "deskway-ai-v1")
}

func deriveKey(key []byte, info string) []byte {
	derived, err := hkdf.Key(sha256.New, key, nil, info, 32)
	if err != nil {
		panic(err)
	}
	return derived
}

func ComputerKey(hostRoot []byte, account, host string) []byte {
	return KeyMAC(hostRoot, Fields(account, host))
}

// OfferContext is the authenticated context common to the offer and its answer.
// AI and Grant are empty for controller offers, and identify the AI client and approval
// on AI offers. The session mode is bound along with the type of controller.
type OfferContext struct {
	Account, Host, Login, Session, Nonce, Page, Mode, AI, Grant string
	Epoch                                                       uint64
	Takeover                                                    bool
}

func (c OfferContext) transcript(label, offer string, extra ...string) []byte {
	offerHash := sha256.Sum256([]byte(offer))
	fields := []string{label, c.Account, c.Host, strconv.FormatUint(c.Epoch, 10),
		c.Login, c.Session, c.Nonce, bit(c.Takeover), c.Page, c.Mode, c.AI, c.Grant, string(offerHash[:])}
	return Fields(append(fields, extra...)...)
}

func (c OfferContext) Offer(sdp string) []byte { return c.transcript("offer-v3", sdp) }

func (c OfferContext) Answer(offer, answer string) []byte {
	answerHash := sha256.Sum256([]byte(answer))
	return c.transcript("answer-v3", offer, string(answerHash[:]))
}

func bit(value bool) string {
	if value {
		return "1"
	}
	return "0"
}

const (
	UpdateRekey  = "rekey"
	UpdateGrant  = "ai-grant"
	UpdateRemove = "ai-removal"
	UpdateSwitch = "ai-switch"
)

// KeyUpdate is one account-authorized change delivered to a computer.
type KeyUpdate struct {
	Kind    string `json:"kind"`
	ID      string `json:"id"`
	Epoch   uint64 `json:"epoch"`
	Next    uint64 `json:"next,omitempty"`
	Nonce   string `json:"nonce,omitempty"`
	Wrapped string `json:"wrapped,omitempty"`
	AI      string `json:"ai_id,omitempty"`
	Grant   string `json:"grant,omitempty"`
	Key     string `json:"key,omitempty"`
	Counter uint64 `json:"counter,omitempty"`
	Allow   bool   `json:"allow,omitempty"`
	Admin   bool   `json:"admin,omitempty"`
	MAC     string `json:"mac,omitempty"`
}

func (u KeyUpdate) Transcript(account, host string) []byte {
	fields := []string{u.Kind, account, host, strconv.FormatUint(u.Epoch, 10), u.ID}
	switch u.Kind {
	case UpdateRekey:
		fields = append(fields, strconv.FormatUint(u.Next, 10))
	case UpdateGrant:
		fields = append(fields, u.AI, u.Grant, u.Key)
	case UpdateRemove:
		fields = append(fields, u.AI, u.Grant)
	case UpdateSwitch:
		fields = append(fields, strconv.FormatUint(u.Counter, 10), bit(u.Allow), bit(u.Admin))
	}
	return Fields(fields...)
}

func (u KeyUpdate) RekeyCipher(key []byte, account, host string) (cipher.AEAD, error) {
	info := Fields(UpdateRekey, account, host, strconv.FormatUint(u.Epoch, 10))
	block, err := aes.NewCipher(deriveKey(key, string(info)))
	if err != nil {
		return nil, err
	}
	return cipher.NewGCM(block)
}

type AIApproval struct {
	ID    string `json:"id"`
	AI    string `json:"ai_id"`
	Key   string `json:"key"`
	Epoch uint64 `json:"epoch"`
	MAC   string `json:"mac"`
}

func (a AIApproval) Transcript(account string) []byte {
	return Fields("ai-approval", account, a.ID, a.AI, a.Key, strconv.FormatUint(a.Epoch, 10))
}
