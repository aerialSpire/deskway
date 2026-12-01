// Package proto embeds the shared protocol version definition.
package proto

import "embed"

// Files contains the version definition and authentication vectors.
//
//go:embed version.json host-key-vectors.json
var Files embed.FS
