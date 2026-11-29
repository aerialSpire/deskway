// Package web embeds the browser client.
package web

import (
	"embed"
	"io/fs"
	"mime"
)

//go:embed static
var files embed.FS

func init() {
	// The standard library's built-in MIME table lacks WOFF2.
	if err := mime.AddExtensionType(".woff2", "font/woff2"); err != nil {
		panic(err)
	}
}

// Files returns the client's static files.
func Files() fs.FS {
	sub, err := fs.Sub(files, "static")
	if err != nil {
		panic(err)
	}
	return sub
}
