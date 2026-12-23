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
	"encoding/json"
	"errors"
	"slices"
	"sort"
	"strconv"
	"strings"
	"unicode/utf8"

	"golang.org/x/text/unicode/norm"

	spec "deskway/proto"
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

var passwordRanges = func() [][2]rune {
	module, err := spec.Files.ReadFile("password-unicode.js")
	if err != nil {
		panic(err)
	}
	_, data, _ := strings.Cut(string(module), "export default ")
	var ranges [][2]rune
	if err := json.Unmarshal([]byte(strings.TrimSuffix(strings.TrimSpace(data), ";")), &ranges); err != nil {
		panic(err)
	}
	return ranges
}()

func PasswordKeys(password string, salt []byte, serverID string) (login, hostRoot, aiRoot []byte, err error) {
	if !utf8.ValidString(password) {
		return nil, nil, nil, errors.New("password must be valid UTF-8")
	}
	for _, cp := range password {
		i := sort.Search(len(passwordRanges), func(i int) bool { return passwordRanges[i][1] >= cp })
		if i == len(passwordRanges) || cp < passwordRanges[i][0] {
			return nil, nil, nil, errors.New("password contains a character outside Unicode 15.0")
		}
	}
	master, err := pbkdf2.Key(sha256.New, plainNFC(password), salt, PasswordIterations, 32)
	if err != nil {
		return nil, nil, nil, err
	}
	return deriveKey(master, "deskway-login-v1"+serverID),
		deriveKey(master, "deskway-host-v1"),
		deriveKey(master, "deskway-ai-v1"), nil
}

// x/text uses stream-safe NFC. Split at literal joiners (normalization boundaries)
// so we can detect inserted joiners and normalize those runs without the stream limit.
func plainNFC(text string) string {
	const joiner = "\u034f"
	segments := strings.Split(text, joiner)
	for i, segment := range segments {
		segments[i] = norm.NFC.String(segment)
		if strings.Contains(segments[i], joiner) {
			segments[i] = composeUnbounded(segment)
		}
	}
	return strings.Join(segments, joiner)
}

func composeUnbounded(text string) string {
	type character struct {
		value rune
		class uint8
	}
	var ordered []character
	marks := 0
	orderMarks := func() {
		slices.SortStableFunc(ordered[marks:], func(a, b character) int { return int(a.class) - int(b.class) })
	}
	for _, original := range text {
		for _, value := range norm.NFD.String(string(original)) {
			class := norm.NFD.PropertiesString(string(value)).CCC()
			if class == 0 {
				orderMarks()
				marks = len(ordered) + 1
			}
			ordered = append(ordered, character{value, class})
		}
	}
	orderMarks()
	out := make([]rune, 0, len(ordered))
	starter, previous := -1, uint8(0)
	for _, c := range ordered {
		if starter >= 0 && (previous == 0 || previous < c.class) {
			// A two-character input never reaches the stream-safe limit. Each
			// successful composition replaces the starter, including Hangul.
			if pair := []rune(norm.NFC.String(string([]rune{out[starter], c.value}))); len(pair) == 1 {
				out[starter] = pair[0]
				continue
			}
		}
		if c.class == 0 {
			starter = len(out)
		}
		previous = c.class
		out = append(out, c.value)
	}
	return string(out)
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
// on AI offers. Device is the device a controller session is for: the host's own id or one
// of its proxied devices, so the server cannot send the session to another device of that host.
type OfferContext struct {
	Account, Host, Login, Session, Nonce, Page, AI, Grant, Device string
	Epoch                                                         uint64
}

func (c OfferContext) transcript(label, offer string, extra ...string) []byte {
	offerHash := sha256.Sum256([]byte(offer))
	fields := []string{label, c.Account, c.Host, strconv.FormatUint(c.Epoch, 10),
		c.Login, c.Session, c.Nonce}
	if c.AI == "" {
		fields = append(fields, c.Page, c.Device)
	} else {
		fields = append(fields, "0", "", "data", c.AI, c.Grant)
	}
	fields = append(fields, string(offerHash[:]))
	return Fields(append(fields, extra...)...)
}

func (c OfferContext) Offer(sdp string) []byte {
	if c.AI != "" {
		return c.transcript("offer-v3", sdp)
	}
	return c.transcript("offer-v5", sdp)
}

func (c OfferContext) Answer(offer, answer string) []byte {
	answerHash := sha256.Sum256([]byte(answer))
	if c.AI != "" {
		return c.transcript("answer-v3", offer, string(answerHash[:]))
	}
	return c.transcript("answer-v5", offer, string(answerHash[:]))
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
	UpdateSwitch = "device-switch"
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
	// A device switch: which device (its host's own when it is the host), whether AI is allowed
	// and at which level, whether the account's browsers may open it, and administrator rights.
	Device  string `json:"device,omitempty"`
	Allow   bool   `json:"allow,omitempty"`
	Level   string `json:"level,omitempty"`
	Browser bool   `json:"browser,omitempty"`
	Admin   bool   `json:"admin,omitempty"`
	Resume  string `json:"resume,omitempty"`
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
		fields = append(fields, strconv.FormatUint(u.Counter, 10), u.Device, bit(u.Allow), u.Level, bit(u.Browser), bit(u.Admin), u.Resume)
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
