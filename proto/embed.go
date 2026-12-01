// Package proto embeds the shared protocol version definition.
package proto

import "embed"

// Files contains the version definition, authentication vectors and password character ranges.
//
//go:embed version.json host-key-vectors.json password-unicode.js
var Files embed.FS
