package server

import (
	"maps"
	"slices"
	"time"

	"deskway/internal/proto"
)

type grantChanges struct {
	Epoch   uint64                     `json:"epoch"`
	Updates map[string]proto.KeyUpdate `json:"updates"`
}

type keySwitchPlan struct {
	Epoch   uint64             `json:"epoch"`
	Counter uint64             `json:"counter"`
	Resume  string             `json:"resume,omitempty"`
	Missing []proto.AIApproval `json:"missing"`
}

// switchTargetLocked finds the host that enforces a device's switch, and the switch it has now:
// the host's own record for its own device, else the proxied device's record.
func (s *Store) switchTargetLocked(account, device string) (string, *HostRecord, *DeviceSwitch, error) {
	host, current := device, (*DeviceSwitch)(nil)
	if p := s.Proxied[device]; p != nil {
		host, current = p.Host, p.Switch
	}
	d := s.Hosts[host]
	if d == nil || d.Owner != account || s.Users[account] == nil {
		return "", nil, nil, errNoUser
	}
	if host == device {
		current = d.Switch
	}
	return host, d, current, nil
}

func (s *Store) keySwitchPlan(account, device string) (keySwitchPlan, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	_, d, current, err := s.switchTargetLocked(account, device)
	if err != nil {
		return keySwitchPlan{}, err
	}
	u := s.Users[account]
	if d.KeyStatus != hostReady || queueTail(d) != u.Epoch {
		return keySwitchPlan{}, errKeyConflict
	}
	plan := keySwitchPlan{Epoch: u.Epoch, Missing: []proto.AIApproval{}}
	if current != nil {
		plan.Counter = current.Counter
	}
	for _, b := range s.Browsers {
		if a := b.Approval; b.Owner == account && b.Approved && a != nil && a.Epoch == u.Epoch && !d.Granted[a.ID] {
			plan.Missing = append(plan.Missing, *a)
		}
	}
	return plan, nil
}

func (s *Store) rejectKeyClient(account, approver, id string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	b := s.Browsers[id]
	if !s.liveControllerLocked(account, approver) || b == nil || b.Owner != account || b.Approved || b.Role != proto.RoleAI {
		return errNoBrowser
	}
	return s.commitLocked(func() { delete(s.Browsers, id) })
}

func (s *Store) approvalForLogin(account, login string) *proto.AIApproval {
	s.mu.Lock()
	defer s.mu.Unlock()
	b, u := s.Browsers[login], s.Users[account]
	if b == nil || u == nil || !b.Approved || b.Owner != account || b.Approval == nil || b.Approval.Epoch != u.Epoch {
		return nil
	}
	return b.Approval
}

func validUpdateMAC(update proto.KeyUpdate, epoch uint64, kind string) bool {
	if update.Epoch != epoch || update.Kind != kind {
		return false
	}
	_, idErr := proto.DecodeKey(update.ID, 16)
	_, macErr := proto.DecodeKey(update.MAC, 32)
	return idErr == nil && macErr == nil
}

func (s *Store) validateGrantChangesLocked(account string, a proto.AIApproval, changes grantChanges, kind string) error {
	if changes.Epoch != a.Epoch {
		return errKeyConflict
	}
	count := 0
	for id, host := range s.Hosts {
		if host.Owner != account || host.KeyStatus != hostReady || queueTail(host) != a.Epoch {
			continue
		}
		update, exists := changes.Updates[id]
		if !exists || !validUpdateMAC(update, a.Epoch, kind) || update.AI != a.AI || update.Grant != a.ID ||
			(kind == proto.UpdateGrant && update.Key != a.Key) {
			return errKeyUpdate
		}
		count++
	}
	if count != len(changes.Updates) {
		return errKeyConflict
	}
	return nil
}

func (s *Store) queueGrantChangesLocked(changes grantChanges) {
	for id, update := range changes.Updates {
		d := *s.Hosts[id]
		d.KeyUpdates = append(slices.Clone(d.KeyUpdates), update)
		d.Granted = maps.Clone(d.Granted)
		if update.Kind == proto.UpdateGrant {
			if d.Granted == nil {
				d.Granted = map[string]bool{}
			}
			d.Granted[update.Grant] = true
		} else {
			delete(d.Granted, update.Grant)
		}
		s.Hosts[id] = &d
	}
}

func (s *Store) approveKeyClient(account, approver, id string, approval proto.AIApproval, changes grantChanges, now time.Time) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if !s.liveControllerLocked(account, approver) || s.Users[account].Epoch != approval.Epoch {
		return errKeyConflict
	}
	b := s.Browsers[id]
	if b == nil || b.Owner != account || b.Role != proto.RoleAI {
		return errNoBrowser
	}
	if b.Approved {
		if b.Approval != nil && *b.Approval == approval {
			return nil
		}
		return errKeyConflict
	}
	if b.Key == nil || now.Unix() >= b.Created+int64(pendingBrowserTTL.Seconds()) {
		return errNoBrowser
	}
	_, idErr := proto.DecodeKey(approval.ID, 16)
	_, macErr := proto.DecodeKey(approval.MAC, 32)
	if idErr != nil || macErr != nil || approval.AI != b.Key.Cred || approval.Key != b.Key.Key || b.Key.Alg != -7 {
		return errKeyUpdate
	}
	for _, current := range s.Browsers {
		if current.Owner == account && current.Approval != nil &&
			(current.Approval.ID == approval.ID || current.Approval.AI == approval.AI) {
			return errKeyConflict
		}
	}
	if err := s.validateGrantChangesLocked(account, approval, changes, proto.UpdateGrant); err != nil {
		return err
	}
	return s.commitLocked(func() {
		authorized := *b
		authorized.Approved, authorized.Pickup, authorized.Approval = true, true, &approval
		s.Browsers[id] = &authorized
		s.queueGrantChangesLocked(changes)
	})
}

func (s *Store) keyApprovals(account string) []proto.AIApproval {
	s.mu.Lock()
	defer s.mu.Unlock()
	list := []proto.AIApproval{}
	if u := s.Users[account]; u != nil {
		for _, b := range s.Browsers {
			if b.Owner == account && b.Approved && b.Approval != nil && b.Approval.Epoch == u.Epoch {
				list = append(list, *b.Approval)
			}
		}
	}
	return list
}

func (s *Store) removeKeyClient(account, approver, id string, changes grantChanges) ([]string, string, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if !s.liveControllerLocked(account, approver) {
		return nil, "", errKeyConflict
	}
	b := s.Browsers[id]
	if b == nil || b.Owner != account || b.Role != proto.RoleAI || !b.Approved || b.Approval == nil {
		return nil, "", errNoBrowser
	}
	if err := s.validateGrantChangesLocked(account, *b.Approval, changes, proto.UpdateRemove); err != nil {
		return nil, "", err
	}
	var profiles []string
	err := s.commitLocked(func() {
		delete(s.Browsers, id)
		profiles = s.mcpRemoveLocked(map[string]bool{id: true})
		s.queueGrantChangesLocked(changes)
	})
	return profiles, b.Approval.ID, err
}

// setKeySwitch queues a signed device switch for the host that enforces it, with the AI grants
// that host still lacks when the switch allows AI.
func (s *Store) setKeySwitch(account, approver, device string, grantUpdates []proto.KeyUpdate, sw proto.KeyUpdate) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	host, d, current, err := s.switchTargetLocked(account, device)
	if err != nil {
		return err
	}
	counter := uint64(0)
	if current != nil {
		counter = current.Counter
	}
	if !s.liveControllerLocked(account, approver) || d.KeyStatus != hostReady ||
		sw.Epoch != s.Users[account].Epoch || sw.Epoch != queueTail(d) ||
		sw.Counter <= counter || sw.Counter > maxEpoch {
		return errKeyConflict
	}
	if !validUpdateMAC(sw, sw.Epoch, proto.UpdateSwitch) || sw.Device != device ||
		sw.Allow != proto.ValidLevel(sw.Level) || !sw.Allow && (sw.Admin || len(grantUpdates) != 0) ||
		sw.Admin && host != device {
		return errKeyUpdate
	}
	active := map[string]proto.AIApproval{}
	for _, b := range s.Browsers {
		if b.Owner == account && b.Approved && b.Approval != nil && b.Approval.Epoch == sw.Epoch && !d.Granted[b.Approval.ID] {
			active[b.Approval.ID] = *b.Approval
		}
	}
	for _, update := range grantUpdates {
		a, ok := active[update.Grant]
		if !ok || !validUpdateMAC(update, sw.Epoch, proto.UpdateGrant) || a.AI != update.AI || a.Key != update.Key {
			return errKeyUpdate
		}
		delete(active, update.Grant)
	}
	return s.commitLocked(func() {
		for _, update := range grantUpdates {
			s.queueGrantChangesLocked(grantChanges{Updates: map[string]proto.KeyUpdate{host: update}})
		}
		next := *s.Hosts[host]
		next.KeyUpdates = append(slices.Clone(next.KeyUpdates), sw)
		state := &DeviceSwitch{Counter: sw.Counter, AI: sw.Allow, Level: sw.Level, Browser: sw.Browser, Admin: sw.Admin}
		if host == device {
			next.Switch = state
		} else {
			proxied := *s.Proxied[device]
			proxied.Switch = state
			s.Proxied[device] = &proxied
		}
		s.Hosts[host] = &next
	})
}
