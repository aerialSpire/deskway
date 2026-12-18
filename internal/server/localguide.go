package server

import (
	"bytes"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"encoding/xml"
	"fmt"
	"html/template"
	"io/fs"
	"net"
	"net/http"
	"net/netip"
	"path"
	"regexp"
	"strings"
)

func localGuideURL(host string, port uint16, advertisedIPv4 func() netip.Addr) string {
	if name, _, err := net.SplitHostPort(host); err == nil {
		host = name
	}
	ip, _ := netip.ParseAddr(host)
	if !ip.Is4() || !ip.IsPrivate() {
		ip = advertisedIPv4()
	}
	if !ip.IsValid() {
		return ""
	}
	return fmt.Sprintf("http://%s:%d/", ip, port)
}

// GuideHandler serves a standalone HTTP page and the two ways to download the CA.
func (ca *LocalCA) GuideHandler(web fs.FS, httpsPort uint16) (http.Handler, error) {
	page, err := template.ParseFS(web, "local/guide.html")
	if err != nil {
		return nil, err
	}
	// These URLs contain only embedded assets. The guide needs no extra HTTP routes.
	encodeDataURL := func(body []byte, mime string) template.URL {
		return template.URL("data:" + mime + ";base64," + base64.StdEncoding.EncodeToString(body))
	}
	dataURL := func(path, mime string) (template.URL, error) {
		body, err := fs.ReadFile(web, path)
		return encodeDataURL(body, mime), err
	}
	const fontPath = "fonts/InterVariable-latin.woff2"
	font, err := dataURL(fontPath, "font/woff2")
	if err != nil {
		return nil, err
	}
	css, err := flatStyles(web)
	if err != nil {
		return nil, err
	}
	// The sheet names its fonts from styles/, one folder down.
	design := encodeDataURL(bytes.ReplaceAll(css, []byte("../"+fontPath), []byte(font)), "text/css")
	language, err := dataURL("js/core/language.js", "text/javascript")
	if err != nil {
		return nil, err
	}
	script, err := dataURL("local/guide.js", "text/javascript")
	if err != nil {
		return nil, err
	}
	// Every language the web client has, by its catalog's name.
	names, err := fs.Glob(web, "i18n/*.json")
	if err != nil {
		return nil, err
	}
	catalogs := make(map[string]map[string]string)
	for _, name := range names {
		lang := strings.TrimSuffix(path.Base(name), ".json")
		body, err := fs.ReadFile(web, name)
		if err != nil {
			return nil, err
		}
		var catalog map[string]string
		if err := json.Unmarshal(body, &catalog); err != nil {
			return nil, err
		}
		text := make(map[string]string)
		for key, value := range catalog {
			if strings.HasPrefix(key, "guide.") || key == "common.continue" {
				text[key] = value
			}
		}
		catalogs[lang] = text
	}
	model := struct {
		Design, Language, Script template.URL
		Catalogs                 map[string]map[string]string
		Title, Fingerprint, Name string
		HubURL                   string
	}{design, language, script, catalogs, catalogs["en"]["guide.title"], ca.Fingerprint(), ca.root.Subject.CommonName, ca.passwordOrigin(int(httpsPort))}
	// The template has no request data, so render it once. Only its bootstrap script may run.
	var html bytes.Buffer
	if err := page.Execute(&html, model); err != nil {
		return nil, err
	}
	_, tail, _ := strings.Cut(html.String(), `<script type="module">`)
	bootstrap, _, _ := strings.Cut(tail, "</script>")
	hash := sha256.Sum256([]byte(strings.ReplaceAll(bootstrap, "\r\n", "\n")))
	csp := "default-src 'none'; font-src data:; style-src 'unsafe-inline' data:; script-src data: 'sha256-" +
		base64.StdEncoding.EncodeToString(hash[:]) + "'; frame-ancestors 'none'; base-uri 'none'"

	profile := ca.mobileconfig()
	return securityHeaders(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		if r.Method == http.MethodGet {
			switch r.URL.Path {
			case "/":
				w.Header().Set("Content-Security-Policy", csp)
				w.Header().Set("Content-Type", "text/html; charset=utf-8")
				_, _ = w.Write(html.Bytes())
				return
			case "/local/ca.crt":
				ca.serveCertificate(w, r)
				return
			case "/local/ca.mobileconfig":
				serveCAFile(w, "deskway-ca.mobileconfig", "application/x-apple-aspen-config", profile)
				return
			}
		}
		http.NotFound(w, r)
	}), false), nil
}

func (ca *LocalCA) serveCertificate(w http.ResponseWriter, _ *http.Request) {
	serveCAFile(w, "deskway-ca.crt", "application/x-x509-ca-cert", ca.root.Raw)
}

func serveCAFile(w http.ResponseWriter, name, mime string, data []byte) {
	w.Header().Set("Content-Type", mime)
	w.Header().Set("Content-Disposition", "attachment; filename="+name)
	_, _ = w.Write(data)
}

func (ca *LocalCA) mobileconfig() []byte {
	var name bytes.Buffer
	_ = xml.EscapeText(&name, []byte(ca.root.Subject.CommonName))
	fp := ca.Fingerprint()
	digest, _ := hex.DecodeString(fp)
	// Use two stable UUIDs so re-downloading the same CA identifies the same profile and payload.
	uuid := func(b []byte) string {
		b[6] = b[6]&0x0f | 0x80
		b[8] = b[8]&0x3f | 0x80
		return fmt.Sprintf("%x-%x-%x-%x-%x", b[:4], b[4:6], b[6:8], b[8:10], b[10:16])
	}
	return fmt.Appendf(nil, `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>PayloadType</key><string>Configuration</string>
  <key>PayloadVersion</key><integer>1</integer>
  <key>PayloadIdentifier</key><string>org.deskway.local-ca.%[1]s</string>
  <key>PayloadUUID</key><string>%[2]s</string>
  <key>PayloadDisplayName</key><string>%[4]s</string>
  <key>PayloadContent</key>
  <array>
    <dict>
      <key>PayloadType</key><string>com.apple.security.root</string>
      <key>PayloadVersion</key><integer>1</integer>
      <key>PayloadIdentifier</key><string>org.deskway.local-ca.%[1]s.certificate</string>
      <key>PayloadUUID</key><string>%[3]s</string>
      <key>PayloadDisplayName</key><string>%[4]s</string>
      <key>PayloadCertificateFileName</key><string>deskway-ca.crt</string>
      <key>PayloadContent</key><data>%[5]s</data>
    </dict>
  </array>
</dict>
</plist>
`, fp, uuid(digest[:16]), uuid(digest[16:]), name.String(), base64.StdEncoding.EncodeToString(ca.root.Raw))
}

var styleImport = regexp.MustCompile(`@import url\("([^"]+)"\);\n?`)

// The client's styles as one sheet, for a page that carries them inline: styles/app.css with each part it imports in its
// place, in its order.
func flatStyles(web fs.FS) ([]byte, error) {
	entry, err := fs.ReadFile(web, "styles/app.css")
	if err != nil {
		return nil, err
	}
	var failed error
	flat := styleImport.ReplaceAllFunc(entry, func(line []byte) []byte {
		part, err := fs.ReadFile(web, "styles/"+string(styleImport.FindSubmatch(line)[1]))
		if err != nil {
			failed = err
		}
		return append(part, '\n')
	})
	return flat, failed
}
