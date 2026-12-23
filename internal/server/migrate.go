package server

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"

	"deskway/internal/proto"
)

// migrations[n] turns a state document of format n into format n+1. Each step is a pure
// function of the document: the store saves the result atomically after loading, so an
// interrupted upgrade leaves the old file in place and running it again gives the same result.
// Records keep their ids, so accounts, hosts, keys, grants and links survive.
var migrations = map[int]func(doc map[string]json.RawMessage) error{
	2: migrateHostsAndSwitches,
}

// migrateState returns raw in the current format, unchanged when it already is.
func migrateState(raw []byte) ([]byte, error) {
	var doc map[string]json.RawMessage
	if err := json.Unmarshal(raw, &doc); err != nil {
		return nil, err
	}
	var format int
	if err := json.Unmarshal(doc["format"], &format); err != nil {
		return nil, fmt.Errorf("no format: %w", err)
	}
	if format == stateVersion {
		return raw, nil
	}
	for ; format < stateVersion; format++ {
		step := migrations[format]
		if step == nil {
			break
		}
		if err := step(doc); err != nil {
			return nil, fmt.Errorf("format %d: %w", format, err)
		}
		doc["format"] = json.RawMessage(fmt.Sprint(format + 1))
	}
	if format != stateVersion {
		return nil, fmt.Errorf("unsupported state format %d: start with a new state file", format)
	}
	return json.Marshal(doc)
}

// keepOlderState copies a state file of an older format to path.format-N, once, before the
// store replaces it with the migrated one: a way back if the new release is not kept.
func keepOlderState(path string) error {
	raw, err := os.ReadFile(path)
	if errors.Is(err, os.ErrNotExist) {
		return nil
	} else if err != nil {
		return err
	}
	var head struct {
		Format int `json:"format"`
	}
	if json.Unmarshal(raw, &head) != nil || head.Format >= stateVersion || migrations[head.Format] == nil {
		return nil
	}
	backup := fmt.Sprintf("%s.format-%d", path, head.Format)
	if _, err := os.Stat(backup); err == nil {
		return nil
	}
	return writeFile(backup, raw)
}

// migrateHostsAndSwitches (2 → 3) renames the computers to hosts and turns each host's AI switch
// into the switch of its own device. A host that allowed AI allowed everything, so it keeps the
// full level; its browsers could always open it, so browser access stays on.
func migrateHostsAndSwitches(doc map[string]json.RawMessage) error {
	var hosts map[string]map[string]json.RawMessage
	if err := json.Unmarshal(doc["devices"], &hosts); err != nil {
		return fmt.Errorf("devices: %w", err)
	}
	for id, host := range hosts {
		var old struct {
			Counter uint64 `json:"switch_counter"`
			Allow   bool   `json:"switch_allow"`
			Admin   bool   `json:"switch_admin"`
		}
		b, _ := json.Marshal(host)
		if err := json.Unmarshal(b, &old); err != nil {
			return fmt.Errorf("host %s: %w", id, err)
		}
		delete(host, "switch_counter")
		delete(host, "switch_allow")
		delete(host, "switch_admin")
		if old.Counter == 0 {
			continue
		}
		sw := DeviceSwitch{Counter: old.Counter, AI: old.Allow, Browser: true, Admin: old.Allow && old.Admin}
		if old.Allow {
			sw.Level = proto.LevelFull
		}
		host["switch"], _ = json.Marshal(sw)
	}
	encoded, err := json.Marshal(hosts)
	if err != nil {
		return err
	}
	doc["hosts"] = encoded
	delete(doc, "devices")
	return nil
}
