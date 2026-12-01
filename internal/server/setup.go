package server

import (
	"mime"
	"net/http"
)

// Requiring application/json forces cross-origin browser POSTs through a CORS preflight, which this server never approves.
func sameOriginJSON(w http.ResponseWriter, r *http.Request) bool {
	for _, site := range r.Header.Values("Sec-Fetch-Site") {
		if site != "same-origin" && site != "none" {
			http.Error(w, "same-origin request required", http.StatusForbidden)
			return false
		}
	}
	if content, _, _ := mime.ParseMediaType(r.Header.Get("Content-Type")); content != "application/json" {
		http.Error(w, "application/json required", http.StatusUnsupportedMediaType)
		return false
	}
	return true
}
