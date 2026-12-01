package server

import (
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestStateReplacementConfirmsAnAmbiguousCommit(t *testing.T) {
	path := filepath.Join(t.TempDir(), "state.json")
	payload := []byte("new state")
	attempts := 0
	err := writeFileWithRename(path, payload, func(from, to string) error {
		attempts++
		if err := replaceStateFile(from, to); err != nil {
			return err
		}
		if attempts == 1 {
			return errors.New("temporary error after replacement")
		}
		return nil
	})
	if err != nil || attempts != 2 {
		t.Fatalf("confirmed after %d attempts: %v", attempts, err)
	}
	if got, err := os.ReadFile(path); err != nil || string(got) != string(payload) {
		t.Fatalf("on-disk state: %q, %v", got, err)
	}
}

// While a store is open, a second one cannot open the file: its saves would overwrite each
// other.
func TestTheStateFileHasOneOwner(t *testing.T) {
	f := newFixture(t)
	if _, err := OpenStore(f.data); !errors.Is(err, ErrLocked) {
		t.Fatalf("second open: %v", err)
	}
	if err := f.s.store.Close(); err != nil {
		t.Fatal(err)
	}
	s, err := OpenStore(f.data)
	if err != nil {
		t.Fatalf("open after close: %v", err)
	}
	s.Close()
}

func TestStateReplacementWhileSnapshotIsOpen(t *testing.T) {
	path := filepath.Join(t.TempDir(), "state.json")
	s, err := OpenStore(path)
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()

	snapshot, err := openStateSnapshot(path)
	if err != nil {
		t.Fatal(err)
	}

	s.Users["operator"] = &User{Name: "me", Admin: true}
	var previous, current Store
	snapshotDone := make(chan error)
	time.AfterFunc(50*time.Millisecond, func() {
		err := json.NewDecoder(snapshot).Decode(&previous)
		snapshotDone <- errors.Join(err, snapshot.Close())
	})
	saveErr := s.saveLocked()
	if err := <-snapshotDone; err != nil {
		t.Fatalf("read and close snapshot: %v", err)
	}
	if saveErr != nil {
		t.Fatal(saveErr)
	}
	if err := readState(path, &current); err != nil {
		t.Fatal(err)
	}
	if previous.HasAdmin() || !current.HasAdmin() {
		t.Fatal("expected the open snapshot to keep its original state and a new read to see the replacement")
	}
}
