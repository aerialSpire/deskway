package server

import (
	"bytes"
	"compress/gzip"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io/fs"
	"mime"
	"net/http"
	"path"
	"regexp"
	"strconv"
	"strings"
	"time"

	"deskway/internal/proto"
	spec "deskway/proto"
)

const unicodeTable = "proto/password-unicode.js"

type webAsset struct {
	body, gzip []byte
	mime, tag  string
}

type webClient struct {
	version, scriptPolicy string
	files                 map[string]webAsset
}

func newWebClient(source fs.FS) *webClient {
	raw := make(map[string][]byte)
	hash := sha256.New()
	add := func(name string, data []byte) {
		fmt.Fprintf(hash, "%s\x00%d\x00", name, len(data))
		hash.Write(data)
		raw[name] = data
	}
	table, err := spec.Files.ReadFile("password-unicode.js")
	if err != nil {
		panic(err)
	}
	add(unicodeTable, table)
	if err := fs.WalkDir(source, ".", func(name string, entry fs.DirEntry, err error) error {
		if err != nil || entry.IsDir() {
			return err
		}
		data, err := fs.ReadFile(source, name)
		if err == nil {
			add(name, data)
		}
		return err
	}); err != nil {
		panic(err)
	}
	client := &webClient{version: hex.EncodeToString(hash.Sum(nil))[:12], files: make(map[string]webAsset, len(raw)+1)}
	index, hasClient := raw["index.html"]
	if hasClient {
		imports, _ := json.Marshal(map[string]any{"imports": map[string]string{"/" + unicodeTable: client.prefix() + unicodeTable}})
		guard := raw["js/boot-guard.js"]
		hashScript := func(source []byte) string {
			digest := sha256.Sum256(source)
			return "'sha256-" + base64.StdEncoding.EncodeToString(digest[:]) + "'"
		}
		// HTML parsers normalize line endings before checking an inline script's hash.
		guard = bytes.ReplaceAll(bytes.TrimPrefix(guard, []byte("\xef\xbb\xbf")), []byte("\r\n"), []byte("\n"))
		client.scriptPolicy = "script-src 'self' " + hashScript(imports) + " " + hashScript(guard)
		// The cached launch can wait on the session before the app stylesheet and first view are ready.
		index = bytes.ReplaceAll(index, []byte("/*boot-spinner*/"), raw["styles/components/spinner.css"])
		index = bytes.ReplaceAll(index, []byte("<!--import-map-->"), []byte("<script type=\"importmap\">"+string(imports)+"</script>"))
		index = bytes.ReplaceAll(index, []byte("<!--boot-guard-->"), []byte("<script>"+string(guard)+"</script>"))
		index = bytes.ReplaceAll(index, []byte("<!--build-path-->"), []byte(client.prefix()+"client-build.json"))
		index = bytes.ReplaceAll(index, []byte("<!--app-mark-->"), []byte("data:image/svg+xml;base64,"+base64.StdEncoding.EncodeToString(raw["icons/mark-controller.svg"])))
		index = bytes.ReplaceAll(index, []byte("<!--client-texts-->"), loadBootTexts(raw))
		index = htmlAsset.ReplaceAllFunc(index, func(attr []byte) []byte {
			return htmlAsset.ReplaceAll(attr, []byte("${1}"+client.prefix()+"${2}\""))
		})
		raw["index.html"] = index
		raw["manifest.json"] = manifestIcon.ReplaceAll(raw["manifest.json"], []byte("${1}"+client.prefix()+"${2}\""))
	}
	for name, data := range raw {
		client.files[name] = makeWebAsset(name, data)
	}
	if hasClient {
		graph := client.assetGraph(index)
		data, err := json.Marshal(graph)
		if err != nil {
			panic(err)
		}
		client.files["client-build.json"] = makeWebAsset("client-build.json", data)
	}
	return client
}

func loadBootTexts(files map[string][]byte) []byte {
	texts := make(map[string]map[string]string)
	for name, data := range files {
		if path.Ext(name) != ".json" || path.Dir(name) != "i18n" {
			continue
		}
		var catalog map[string]string
		if err := json.Unmarshal(data, &catalog); err != nil {
			panic(err)
		}
		lang := strings.TrimSuffix(path.Base(name), ".json")
		text := texts[lang]
		if text == nil {
			text = make(map[string]string)
			texts[lang] = text
		}
		for key, value := range catalog {
			if strings.HasPrefix(key, "boot.") || key == "common.retry" {
				text[key] = value
			}
		}
	}
	result, _ := json.Marshal(texts)
	return result
}

func (c *webClient) prefix() string { return "/v/" + c.version + "/" }

func makeWebAsset(name string, data []byte) webAsset {
	ext := path.Ext(name)
	kind := mime.TypeByExtension(ext)
	switch ext {
	case ".js", ".mjs":
		kind = "text/javascript; charset=utf-8"
	case ".json":
		kind = "application/json; charset=utf-8"
	case ".txt", ".md", ".LICENSE":
		kind = "text/plain; charset=utf-8"
	}
	digest := sha256.Sum256(data)
	asset := webAsset{body: data, mime: kind, tag: hex.EncodeToString(digest[:16])}
	if strings.HasPrefix(kind, "text/") || strings.HasPrefix(kind, "application/json") {
		var compressed bytes.Buffer
		zip := gzip.NewWriter(&compressed)
		_, _ = zip.Write(data)
		_ = zip.Close()
		asset.gzip = compressed.Bytes()
	}
	return asset
}

func (c *webClient) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	name := strings.TrimPrefix(r.URL.Path, "/")
	versioned := strings.HasPrefix(name, "v/")
	if versioned {
		name = strings.TrimPrefix(r.URL.Path, c.prefix())
	} else if name == "" || name == "setup" {
		name = "index.html"
	}
	asset, ok := c.files[name]
	if !ok {
		http.NotFound(w, r)
		return
	}
	if name == "index.html" && c.scriptPolicy != "" {
		w.Header().Set("Content-Security-Policy", w.Header().Get("Content-Security-Policy")+"; "+c.scriptPolicy)
	}
	if versioned {
		w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
	}
	body, tag := asset.body, asset.tag
	if asset.gzip != nil {
		w.Header().Set("Vary", "Accept-Encoding")
		if acceptsGzip(r.Header.Values("Accept-Encoding")) {
			body, tag = asset.gzip, tag+"-gzip"
			w.Header().Set("Content-Encoding", "gzip")
		}
	}
	if asset.mime != "" {
		w.Header().Set("Content-Type", asset.mime)
	}
	w.Header().Set("ETag", `"`+tag+`"`)
	w.Header().Set("Content-Length", strconv.Itoa(len(body)))
	http.ServeContent(w, r, name, time.Time{}, bytes.NewReader(body))
}

func acceptsGzip(headers []string) bool {
	wildcard := false
	for value := range strings.SplitSeq(strings.Join(headers, ","), ",") {
		coding, parameters, _ := strings.Cut(value, ";")
		coding = strings.ToLower(strings.TrimSpace(coding))
		if coding != "gzip" && coding != "*" {
			continue
		}
		accepted := true
		for parameter := range strings.SplitSeq(parameters, ";") {
			key, raw, _ := strings.Cut(strings.TrimSpace(parameter), "=")
			if key == "q" {
				quality, err := strconv.ParseFloat(raw, 64)
				accepted = err == nil && quality > 0 && quality <= 1
			}
		}
		if coding == "gzip" {
			return accepted
		}
		wildcard = accepted
	}
	return wildcard
}

var (
	htmlAsset     = regexp.MustCompile(`((?:href|src)=")((?:icons/|js/|styles/|[^"/]+\.css)[^"]*)"`)
	manifestIcon  = regexp.MustCompile(`("src"\s*:\s*")(icons/[^"]+)"`)
	staticImport  = regexp.MustCompile(`(?m)^\s*(?:import\s*(?:[^"';]+?\s+from\s*)?|export\s+(?:\*|\{[^}]*\})[^"';]*?\s+from\s*)['"]([^'"]+)['"]`)
	dynamicImport = regexp.MustCompile(`\bimport\(\s*['"]([^'"]+)['"]\s*\)`)
	moduleAsset   = regexp.MustCompile(`\bnew URL\(\s*['"]([^'"]+)['"],\s*import\.meta\.url\s*\)`)
	cssURL        = regexp.MustCompile(`url\(\s*["']?([^"')\s]+)["']?\s*\)`)
	fontFace      = regexp.MustCompile(`@font-face\s*\{[^}]*\}`)
)

type clientGraph struct {
	Version  string                    `json:"version"`
	Protocol int                       `json:"protocol"`
	First    map[string]int            `json:"first"`
	Later    map[string]int            `json:"later"`
	Texts    map[string]map[string]int `json:"texts"`
}

// The HTML names the roots. Static imports and URL references follow their importer; dynamic
// imports and the font faces that block drawing the terminal go in the background group.
func (c *webClient) assetGraph(index []byte) clientGraph {
	graph := clientGraph{
		Version: c.version, Protocol: proto.Version,
		First: make(map[string]int), Later: make(map[string]int), Texts: make(map[string]map[string]int),
	}
	size := func(name string) int {
		asset, ok := c.files[name]
		if !ok {
			panic("missing client asset: " + name)
		}
		if asset.gzip != nil {
			return len(asset.gzip)
		}
		return len(asset.body)
	}
	var deferred []string
	var visit func(string, map[string]int)
	visit = func(name string, group map[string]int) {
		// The browser fetches the app's PNG icons itself when it installs the app or draws its tab.
		// Together they outweigh the client.
		if path.Ext(name) == ".png" {
			return
		}
		if _, ok := graph.First[name]; ok {
			return
		}
		if _, ok := group[name]; ok {
			return
		}
		group[name] = size(name)
		body := c.files[name].body
		resolve := func(ref []byte) string {
			// The protocol table lives outside the static tree and is mapped in the document.
			return strings.TrimPrefix(path.Clean("/"+path.Join(path.Dir(name), string(ref))), "/")
		}
		follow := func(pattern *regexp.Regexp, body []byte, action func(string)) {
			for _, match := range pattern.FindAllSubmatch(body, -1) {
				action(resolve(match[1]))
			}
		}
		switch path.Ext(name) {
		case ".js", ".mjs":
			follow(staticImport, body, func(dep string) { visit(dep, group) })
			follow(moduleAsset, body, func(dep string) { visit(dep, group) })
			follow(dynamicImport, body, func(dep string) { deferred = append(deferred, dep) })
		case ".css":
			for _, face := range fontFace.FindAll(body, -1) {
				if bytes.Contains(face, []byte("font-display: block")) {
					follow(cssURL, face, func(dep string) { deferred = append(deferred, dep) })
					body = bytes.Replace(body, face, nil, 1)
				}
			}
			follow(cssURL, body, func(dep string) { visit(dep, group) })
		}
	}

	// Roots use the same paths as the page published for this build.
	for _, match := range versionedHTMLAsset.FindAllSubmatch(index, -1) {
		if name := string(match[1]); name != "client-build.json" {
			visit(name, graph.First)
		}
	}
	visit("manifest.json", graph.First)
	deferred = append(deferred, "index.html")
	for i := 0; i < len(deferred); i++ {
		visit(deferred[i], graph.Later)
	}
	for name := range c.files {
		lang := strings.TrimSuffix(path.Base(name), ".json")
		if path.Ext(name) != ".json" || path.Dir(name) != "i18n" {
			continue
		}
		group := graph.Texts[lang]
		if group == nil {
			group = make(map[string]int)
			graph.Texts[lang] = group
		}
		group[name] = size(name)
	}
	return graph
}

var versionedHTMLAsset = regexp.MustCompile(`(?:href|src)="/v/[0-9a-f]{12}/([^"]+)"`)
