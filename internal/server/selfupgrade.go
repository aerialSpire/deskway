package server

import (
	"archive/tar"
	"bytes"
	"compress/gzip"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"runtime"
	"strings"
)

var (
	ErrUpgradeSourceBuild = errors.New("source build has no release repository")
	ErrUpgradeDirectory   = errors.New("cannot write to the executable's directory")
)

// Upgrade replaces the running executable and bundled clients from a verified release.
func Upgrade(ctx context.Context, tag string) (string, error) {
	if releaseRepository == "" {
		return "", ErrUpgradeSourceBuild
	}
	if runtime.GOOS != "linux" || (runtime.GOARCH != "amd64" && runtime.GOARCH != "arm64") {
		return "", fmt.Errorf("no server release for %s/%s", runtime.GOOS, runtime.GOARCH)
	}
	path, err := realExecutable()
	if err != nil {
		return "", err
	}
	client := &http.Client{Timeout: releaseFetchTimeout}
	return upgradeExecutable(ctx, client, path, releaseRepository, tag, "deskway-server-"+runtime.GOOS+"-"+runtime.GOARCH)
}

func upgradeExecutable(ctx context.Context, client *http.Client, path, repo, tag, packageName string) (string, error) {
	info, err := os.Stat(path)
	if err != nil {
		return "", err
	}
	next, err := os.CreateTemp(filepath.Dir(path), ".deskway-server-*")
	if err != nil {
		return "", fmt.Errorf("%w: %w", ErrUpgradeDirectory, err)
	}
	defer os.Remove(next.Name())
	defer next.Close()

	if tag == "" {
		var metadata bytes.Buffer
		asset := "https://api.github.com/repos/" + repo + "/releases/latest"
		if err := downloadRelease(ctx, client, asset, &metadata, maxReleaseMetadataSize, ""); err != nil {
			return "", err
		}
		var latest struct {
			Tag string `json:"tag_name"`
		}
		if err := json.Unmarshal(metadata.Bytes(), &latest); err != nil {
			return "", err
		}
		tag = latest.Tag
		if tag == "" {
			return "", errors.New("latest release has no tag")
		}
	}
	base := releaseAssetURL(repo, tag)
	var sums bytes.Buffer
	if err := downloadRelease(ctx, client, base+"/SHA256SUMS", &sums, maxReleaseMetadataSize, ""); err != nil {
		return "", err
	}
	hashes, err := parseReleaseChecksums(sums.String())
	if err != nil {
		return "", err
	}
	name := packageName + ".tar.gz"
	if hashes[name] == "" {
		return "", fmt.Errorf("SHA256SUMS has no entry for %s", name)
	}
	archive, err := os.CreateTemp("", "deskway-server-*.tar.gz")
	if err != nil {
		return "", err
	}
	defer os.Remove(archive.Name())
	defer archive.Close()
	if err := downloadRelease(ctx, client, base+"/"+name, archive, maxReleaseAssetSize, hashes[name]); err != nil {
		return "", err
	}
	if _, err := archive.Seek(0, io.SeekStart); err != nil {
		return "", err
	}
	clients := bundledClients(path)
	parent := filepath.Dir(clients)
	if err := os.MkdirAll(parent, 0o755); err != nil {
		return "", fmt.Errorf("%w: %w", ErrUpgradeDirectory, err)
	}
	staged, err := os.MkdirTemp(parent, ".clients-")
	if err != nil {
		return "", fmt.Errorf("%w: %w", ErrUpgradeDirectory, err)
	}
	defer os.RemoveAll(staged)
	if err := extractServerRelease(next, staged, archive, packageName); err != nil {
		return "", err
	}
	if err := os.Chmod(staged, 0o755); err != nil {
		return "", err
	}
	if err := next.Chmod(info.Mode().Perm()); err != nil {
		return "", err
	}
	if err := next.Close(); err != nil {
		return "", err
	}
	if err := installServerRelease(path, next.Name(), clients, staged); err != nil {
		if errors.Is(err, os.ErrPermission) {
			return "", fmt.Errorf("%w: %w", ErrUpgradeDirectory, err)
		}
		return "", err
	}
	return tag, nil
}

func installServerRelease(path, next, clients, staged string) error {
	backup, err := os.MkdirTemp(filepath.Dir(clients), ".previous-clients-")
	if err != nil {
		return err
	}
	old := filepath.Join(backup, "clients")
	keepBackup := false
	defer func() {
		if !keepBackup {
			os.RemoveAll(backup)
		}
	}()
	err = os.Rename(clients, old)
	if err != nil && !errors.Is(err, os.ErrNotExist) {
		return err
	}
	hadClients := err == nil
	restore := func(failure error) error {
		if hadClients {
			if err := os.Rename(old, clients); err != nil {
				keepBackup = true
				return errors.Join(failure, fmt.Errorf("restore bundled clients from %s: %w", old, err))
			}
		}
		return failure
	}
	if err := os.Rename(staged, clients); err != nil {
		return restore(err)
	}
	if err := os.Rename(next, path); err != nil {
		if undo := os.Rename(clients, staged); undo != nil {
			keepBackup = hadClients
			return errors.Join(err, fmt.Errorf("move replacement clients aside (previous clients: %s): %w", old, undo))
		}
		return restore(err)
	}
	return nil
}

func extractServerRelease(binary io.Writer, clients string, src io.Reader, packageName string) error {
	data, err := gzip.NewReader(src)
	if err != nil {
		return err
	}
	defer data.Close()
	archive := tar.NewReader(data)
	var sawBinary, sawClients bool
	for {
		entry, err := archive.Next()
		if err == io.EOF {
			break
		}
		if err != nil {
			return err
		}
		name, inside := strings.CutPrefix(entry.Name, packageName+"/")
		if !inside {
			continue
		}
		client, bundled := strings.CutPrefix(name, "clients/")
		if name != "deskway-server" && (!bundled || client == "") {
			continue
		}
		if entry.Typeflag != tar.TypeReg || entry.Size <= 0 || entry.Size > maxReleaseAssetSize {
			return fmt.Errorf("invalid file in server archive: %s", entry.Name)
		}
		if !bundled {
			if sawBinary {
				return fmt.Errorf("duplicate executable in server archive: %s", entry.Name)
			}
			if _, err := io.Copy(binary, archive); err != nil {
				return err
			}
			sawBinary = true
			continue
		}
		if client == "." || client == ".." || strings.ContainsAny(client, `/\`) {
			return fmt.Errorf("invalid client path in server archive: %s", entry.Name)
		}
		file, err := os.OpenFile(filepath.Join(clients, client), os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o755)
		if err != nil {
			return err
		}
		_, copyErr := io.Copy(file, archive)
		if err := errors.Join(copyErr, file.Chmod(0o755), file.Close()); err != nil {
			return err
		}
		sawClients = true
	}
	if !sawBinary || !sawClients {
		return errors.New("server archive needs an executable and bundled AI clients")
	}
	return nil
}
