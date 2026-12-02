package server

import (
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"sync"
)

// The program for each system, by the names the prompt and the downloads use.
var clientFiles = [...]struct{ OS, Arch, File string }{
	{"windows", "x64", "deskway-windows-x64.exe"},
	{"windows", "arm64", "deskway-windows-arm64.exe"},
	{"macos", "arm64", "deskway-macos-arm64"},
	{"macos", "x64", "deskway-macos-x64"},
	{"linux", "x64", "deskway-linux-x64"},
	{"linux", "arm64", "deskway-linux-arm64"},
}

// knownClientFile is name if it is one of clientFiles, else "".
func knownClientFile(name string) string {
	for _, c := range clientFiles {
		if c.File == name {
			return c.File
		}
	}
	return ""
}

// ClientFile is one program the server has, as GET /api/ai/clients lists it.
type ClientFile struct {
	OS     string `json:"os"`
	Arch   string `json:"arch"`
	File   string `json:"file"`
	SHA256 string `json:"sha256"`
}

type clientPrograms struct {
	dir, bundled string
	mu           sync.Mutex
	fileHashes   map[string]clientFileHash
}

type clientFileHash struct {
	info os.FileInfo
	sum  string
}

// ServeClients configures program distribution before serving HTTP.
// Files in the operator's directory take priority over bundled files.
func (s *Server) ServeClients(dir string) {
	s.programs = installedClientPrograms(dir)
}

func installedClientPrograms(dir string) *clientPrograms {
	bundled := ""
	if path, err := realExecutable(); err == nil {
		bundled = bundledClients(path)
	}
	return newClientPrograms(dir, bundled)
}

func newClientPrograms(dir, bundled string) *clientPrograms {
	return &clientPrograms{dir: dir, bundled: bundled, fileHashes: make(map[string]clientFileHash)}
}

func realExecutable() (string, error) {
	path, err := os.Executable()
	if err != nil {
		return "", err
	}
	return filepath.EvalSymlinks(path)
}

func bundledClients(executable string) string {
	return filepath.Join(filepath.Dir(executable), "..", "share", "deskway", "clients")
}

type clientProgramFile struct {
	*os.File
	info os.FileInfo
	sum  string
}

func (p *clientPrograms) open(name string) (*clientProgramFile, error) {
	if p == nil {
		return nil, nil
	}
	for _, dir := range []string{p.dir, p.bundled} {
		if dir == "" {
			continue
		}
		f, err := p.openClientFile(filepath.Join(dir, name))
		if !errors.Is(err, os.ErrNotExist) {
			return f, err
		}
	}
	return nil, nil
}

func (p *clientPrograms) openClientFile(path string) (*clientProgramFile, error) {
	p.mu.Lock()
	defer p.mu.Unlock()
	st, err := os.Stat(path)
	if err != nil {
		return nil, err
	}
	if !st.Mode().IsRegular() {
		return nil, os.ErrNotExist
	}
	f, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	info, err := f.Stat()
	if err != nil {
		f.Close()
		return nil, err
	}
	cached, ok := p.fileHashes[path]
	if !ok || !os.SameFile(cached.info, info) || cached.info.Size() != info.Size() || !cached.info.ModTime().Equal(info.ModTime()) {
		h := sha256.New()
		_, err := io.Copy(h, f)
		if err == nil {
			_, err = f.Seek(0, io.SeekStart)
		}
		if err != nil {
			f.Close()
			return nil, err
		}
		cached = clientFileHash{info, hex.EncodeToString(h.Sum(nil))}
		p.fileHashes[path] = cached
	}
	return &clientProgramFile{f, info, cached.sum}, nil
}

func (s *Server) handleClients(w http.ResponseWriter, _ *http.Request) {
	list := []ClientFile{}
	for _, c := range clientFiles {
		f, _ := s.programs.open(c.File)
		if f != nil {
			f.Close()
			list = append(list, ClientFile{c.OS, c.Arch, c.File, f.sum})
		}
	}
	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, list)
}

// Downloads are public so a client can get the program before signing in.
func (s *Server) handleDownload(w http.ResponseWriter, r *http.Request) {
	name := r.PathValue("file")
	for _, client := range clientFiles {
		if name != client.File {
			continue
		}
		f, _ := s.programs.open(name)
		if f == nil {
			break
		}
		defer f.Close()
		w.Header().Set("Content-Disposition", `attachment; filename="`+name+`"`)
		w.Header().Set("Content-Type", "application/octet-stream")
		w.Header().Set("ETag", `"`+f.sum+`"`)
		http.ServeContent(w, r, name, f.info.ModTime(), f)
		return
	}
	http.NotFound(w, r)
}
