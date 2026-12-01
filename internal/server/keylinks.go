package server

import (
	"errors"
	"time"

	"deskway/internal/proto"
)

type keySetupDetails struct {
	Kind    string `json:"kind"`
	Name    string `json:"name,omitempty"`
	Account string `json:"account"`
	Salt    string `json:"salt"`
	Epoch   uint64 `json:"epoch"`
}

type keySetupRequest struct {
	Code    string `json:"code"`
	Login   string `json:"login"`
	Name    string `json:"name"`
	Display string `json:"display"`
}

func (s *Store) keyLinkLocked(f *linksFile, digest string) (string, accountLink, keySetupDetails, error) {
	record, link, ok := f.find(digest)
	if !ok || !canonicalHex(link.Account, 16) {
		return "", accountLink{}, keySetupDetails{}, errAccountLink
	}
	if _, err := proto.DecodeKey(link.Salt, 16); err != nil {
		return "", accountLink{}, keySetupDetails{}, errAccountLink
	}
	details := keySetupDetails{Kind: linkSetup, Account: link.Account, Salt: link.Salt, Epoch: link.Epoch}
	u := s.Users[link.Account]
	if record == adminLinkID {
		admin := adminID(s.Users)
		if (link.Kind != "" && link.Kind != linkSetup && link.Kind != linkReset) ||
			(admin != "" && admin != link.Account) || (u != nil && !u.Admin) {
			return "", accountLink{}, keySetupDetails{}, errAccountLink
		}
	} else if record != link.Account || u == nil || u.Admin || link.Kind != linkSetup && link.Kind != linkReset {
		return "", accountLink{}, keySetupDetails{}, errAccountLink
	}
	if u != nil {
		if u.Epoch != link.Epoch || u.Salt != link.Salt || u.Epoch >= maxEpoch {
			return "", accountLink{}, keySetupDetails{}, errAccountLink
		}
		details.Name = u.Name
		if u.Epoch != 0 {
			details.Kind = linkReset
		}
	}
	return record, link, details, nil
}

func (s *Store) keySetupDetails(digest string) (keySetupDetails, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	f, err := openLinks(s.path)
	if err != nil {
		return keySetupDetails{}, err
	}
	defer f.Close()
	_, _, details, err := s.keyLinkLocked(f, digest)
	return details, err
}

func (s *Store) redeemKeyLink(request keySetupRequest, label, address string, now time.Time, displaced loginBinding) (loginBinding, string, loginRevocation, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	f, err := openLinks(s.path)
	if err != nil {
		return loginBinding{}, "", loginRevocation{}, err
	}
	defer f.Close()
	record, link, details, err := s.keyLinkLocked(f, hashToken(request.Code))
	if err != nil {
		return loginBinding{}, "", loginRevocation{}, err
	}
	hash := loginHash(request.Login)
	if hash == "" {
		return loginBinding{}, "", loginRevocation{}, errBadSecret
	}
	account := details.Account
	u := s.Users[account]
	if u == nil && !ValidAccountName(request.Name) || u != nil && request.Name != "" || len([]rune(request.Display)) > 20 {
		return loginBinding{}, "", loginRevocation{}, errBadName
	}
	if u == nil && idOf(s.Users, request.Name) != "" {
		return loginBinding{}, "", loginRevocation{}, errNameTaken
	}
	delete(f.records, record)
	if err := f.save(); err != nil {
		return loginBinding{}, "", loginRevocation{}, err
	}
	var binding loginBinding
	var secret string
	var ended loginRevocation
	err = s.saveKeyChangesLocked(func() {
		var next User
		if u == nil {
			next = User{Name: request.Name, Display: request.Name, Admin: true, Created: now.Unix(), Salt: details.Salt}
		} else {
			next = *u
		}
		next.Epoch, next.Hash = details.Epoch+1, hash
		if request.Display != "" {
			next.Display = request.Display
		}
		s.Users[account] = &next
		if details.Kind == linkReset {
			ended = s.withdrawLoginsLocked(account)
			ended.reset = make(map[string]bool)
			for id, d := range s.Devices {
				if d.Owner == account {
					ended.reset[id] = true
					replacement := *d
					replacement.KeyStatus, replacement.KeyUpdates = hostReset, nil
					replacement.Granted = nil
					s.Devices[id] = &replacement
				}
			}
		}
		s.displaceLoginLocked(displaced)
		id, credential := s.newLoginLocked(account, label, address, now)
		binding, secret = loginBinding{Account: account, Login: id, Epoch: next.Epoch}, credential
	})
	if err != nil {
		f.records[record] = link
		return loginBinding{}, "", loginRevocation{}, errors.Join(err, f.save())
	}
	return binding, secret, ended, nil
}
