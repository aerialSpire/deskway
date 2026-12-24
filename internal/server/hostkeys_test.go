package server

import (
	"bytes"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"testing/fstest"
	"time"

	"deskway/internal/proto"
)

func keyAccount(t *testing.T) (*Store, loginCredential, []byte) {
	t.Helper()
	store, err := OpenStore(filepath.Join(t.TempDir(), "state.json"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { store.Close() })
	key := make([]byte, 32)
	key[0] = 1
	credential := loginCredential{User: "owner", Login: proto.EncodeKey(key)}
	store.Users["account"] = &User{Name: credential.User, Salt: newSalt(), Epoch: 1, Hash: loginHash(credential.Login)}
	return store, credential, key
}

func TestFakeSaltUsesASeparateKeyFromAICookieTags(t *testing.T) {
	store, _, _ := keyAccount(t)
	s := &Server{store: store}
	const ai, expiry = "fixture-ai", int64(2_000_000_000)
	salt, account := store.passwordParameters(fmt.Sprintf("%s|%d", ai, expiry))
	first, err := proto.DecodeKey(salt, 16)
	if err != nil {
		t.Fatal(err)
	}
	if hex.EncodeToString(first)+account == s.sign(ai, expiry) {
		t.Fatal("fake salt and AI cookie tag share a MAC key")
	}
}

func TestPasswordKeyRoutes(t *testing.T) {
	f := emptyFixture(t, nil, httptest.NewServer)
	a := f.browser()
	link, err := IssueAdminLink(f.data)
	if err != nil {
		t.Fatal(err)
	}
	code := setupCode(link)
	var setup keySetupDetails
	f.decode(f.do(a, http.MethodGet, "/api/setup?c="+hashToken(code), nil), &setup)
	salt, err := proto.DecodeKey(setup.Salt, 16)
	if err != nil || setup.Kind != linkSetup || setup.Epoch != 0 {
		t.Fatalf("setup details: %+v, %v", setup, err)
	}
	value, _, _, err := proto.PasswordKeys("fixture-password1", salt, f.srv.URL)
	if err != nil {
		t.Fatal(err)
	}
	login := proto.EncodeKey(value)
	want(t, "setup", f.status(a, http.MethodPost, "/api/setup", keySetupRequest{Code: code, Name: "owner", Login: login}), http.StatusOK)
	b := f.browser()
	var binding loginBinding
	f.decode(f.do(b, http.MethodPost, "/api/login", loginCredential{User: "owner", Login: login}), &binding)
	if binding.Account != setup.Account || binding.Login == "" || binding.Epoch != 1 {
		t.Fatalf("login binding: %+v", binding)
	}
	want(t, "new login", f.status(b, http.MethodGet, "/api/me", nil), http.StatusOK)
	plan := f.s.store.rekeyPlan(binding.Account)
	newLogin := proto.EncodeKey(bytes.Repeat([]byte{3}, 32))
	want(t, "change password", f.status(b, http.MethodPost, "/api/password", passwordChange{
		Current: login, New: newLogin, Epoch: plan.Epoch, Computers: plan.Computers, Updates: map[string]proto.KeyUpdate{},
	}), http.StatusNoContent)
	want(t, "first login revoked", f.status(a, http.MethodGet, "/api/me", nil), http.StatusUnauthorized)
	want(t, "initiating login revoked", f.status(b, http.MethodGet, "/api/me", nil), http.StatusUnauthorized)
	want(t, "old credential rejected", f.status(b, http.MethodPost, "/api/login", loginCredential{User: "owner", Login: login}), http.StatusUnauthorized)
	want(t, "new credential accepted", f.status(b, http.MethodPost, "/api/login", loginCredential{User: "owner", Login: newLogin}), http.StatusOK)
}

func TestOldSignalingProtocolRejected(t *testing.T) {
	f := newFixture(t)
	browser := f.signedIn("me")
	for _, path := range []string{"/ws/client?v=5", "/ws/host?v=5"} {
		want(t, path, f.status(browser, http.MethodGet, path, nil), http.StatusUpgradeRequired)
	}
}

func TestEnrollmentRetryAndReplacementAtLimit(t *testing.T) {
	s, login, _ := keyAccount(t)
	now := time.Now()
	first := hostEnrollment{loginCredential: login, ID: randomHex(16), TokenHash: hashToken("first"), Name: "first"}
	if _, _, err := s.enrollHost(first, "first", now, false); err != nil {
		t.Fatal(err)
	}
	if err := s.EnableProxied("account", first.ID, phone(hexID(100), "Phone")); err != nil {
		t.Fatal(err)
	}
	asPhone := hostEnrollment{loginCredential: login, ID: hexID(100), TokenHash: hashToken("phone")}
	if _, _, err := s.enrollHost(asPhone, "phone", now, false); !errors.Is(err, errKeyConflict) {
		t.Fatalf("a computer under a proxied device's id: %v", err)
	}
	for i := 1; i < DefaultLimits.HostsPerAccount; i++ {
		other := hostEnrollment{loginCredential: login, ID: randomHex(16), TokenHash: hashToken(randomHex(32))}
		if _, _, err := s.enrollHost(other, "", now, false); err != nil {
			t.Fatal(err)
		}
	}
	if binding, _, err := s.enrollHost(first, "first", now, false); err != nil || binding.Epoch != 1 {
		t.Fatalf("retry: %+v, %v", binding, err)
	}
	if _, _, err := s.enrollHost(first, "", now, false); !errors.Is(err, errKeyConflict) {
		t.Fatalf("retry without the token: %v", err)
	}
	second := hostEnrollment{loginCredential: login, ID: randomHex(16), TokenHash: hashToken("second"), Name: "second"}
	if _, _, err := s.enrollHost(second, "second", now, false); !errors.Is(err, errComputers) {
		t.Fatalf("limit: %v", err)
	}
	second.Replace, second.ReplaceToken = first.ID, "wrong"
	if _, _, err := s.enrollHost(second, "second", now, false); !errors.Is(err, errKeyConflict) {
		t.Fatalf("invalid token: %v", err)
	}
	second.ReplaceToken = "first"
	if _, retired, err := s.enrollHost(second, "second", now, false); err != nil || retired != first.ID {
		t.Fatalf("replace: %q, %v", retired, err)
	}
	if _, _, err := s.enrollHost(second, "second", now, false); err != nil {
		t.Fatalf("replacement retry: %v", err)
	}
	if status, ok := s.syncHost(first.ID, "first"); !ok || status.Status != hostRemoved {
		t.Fatalf("old enrollment: %+v %v", status, ok)
	}
	if removed, err := s.RemoveDevice("", second.ID); !removed || err != nil {
		t.Fatalf("remove replacement: %v, %v", removed, err)
	}
	if _, _, err := s.enrollHost(second, "second", now, false); !errors.Is(err, errStaleEnrollment) {
		t.Fatalf("a retired enrollment cannot be retried: %v", err)
	}
	third := hostEnrollment{loginCredential: login, ID: randomHex(16), TokenHash: hashToken("third"),
		Name: "third", Replace: second.ID, ReplaceToken: "second"}
	if _, _, err := s.enrollHost(third, "third", now, false); err != nil {
		t.Fatalf("a fresh sign-in can replace a computer removed from the account: %v", err)
	}
}

func TestEnrollmentChecksCredentialAndEpochBeforeCommitting(t *testing.T) {
	s, proof, _ := keyAccount(t)
	now := time.Now()
	request := hostEnrollment{loginCredential: proof, ID: randomHex(16), TokenHash: hashToken("token")}
	request.Login = proto.EncodeKey(make([]byte, 32))
	if _, _, err := s.enrollHost(request, "token", now, true); !errors.Is(err, errLoginProof) {
		t.Fatalf("bad credential passed the preflight: %v", err)
	}
	request.Login = proof.Login
	binding, _, err := s.enrollHost(request, "token", now, true)
	if err != nil || s.Hosts[request.ID] != nil {
		t.Fatalf("valid preflight wrote enrollment or failed: %v", err)
	}
	request.Epoch = binding.Epoch
	// The same password can be current again at a later epoch.
	s.Users[binding.Account].Epoch += 2
	if _, _, err := s.enrollHost(request, "token", now, false); !errors.Is(err, errKeyConflict) {
		t.Fatalf("the checked proof was accepted across epochs: %v", err)
	}
}

func TestOfflineComputerQueuesSeveralPasswordChanges(t *testing.T) {
	s, login, key := keyAccount(t)
	now := time.Now()
	id, token := randomHex(16), randomHex(32)
	if _, _, err := s.enrollHost(hostEnrollment{loginCredential: login, ID: id, TokenHash: hashToken(token)}, "", now, false); err != nil {
		t.Fatal(err)
	}
	first := login
	for epoch := uint64(1); epoch <= 3; epoch++ {
		binding, secret, err := s.createLogin(login, "Browser", "", now, loginBinding{})
		if err != nil {
			t.Fatal(err)
		}
		next := make([]byte, 32)
		next[0] = byte(epoch + 1)
		nonce := make([]byte, 12)
		nonce[0] = byte(epoch)
		entry := proto.KeyUpdate{
			Kind: proto.UpdateRekey, ID: proto.EncodeKey(make([]byte, 16)), Epoch: epoch, Next: epoch + 1,
			Nonce: proto.EncodeKey(nonce),
		}
		entry.ID = proto.EncodeKey(append([]byte{byte(epoch)}, make([]byte, 15)...))
		cipher, err := entry.RekeyCipher(key, "account", id)
		if err != nil {
			t.Fatal(err)
		}
		entry.Wrapped = proto.EncodeKey(cipher.Seal(nil, nonce, next, entry.Transcript("account", id)))
		plan := s.rekeyPlan("account")
		request := passwordChange{login.Login, proto.EncodeKey(next), epoch, plan.Computers, map[string]proto.KeyUpdate{id: entry}}
		if ended, err := s.changePassword("account", binding.Login, request); err != nil || !ended.logins[binding.Login] {
			t.Fatalf("change: %+v %v", ended, err)
		}
		if s.loginOwner(binding.Login, secret, now.Unix()) != "" {
			t.Fatal("previous login survived")
		}
		if _, _, err := s.enrollHost(hostEnrollment{loginCredential: login, ID: id, TokenHash: hashToken(token)}, "", now, false); !errors.Is(err, errLoginProof) {
			t.Fatalf("old credentials enrolled after change: %v", err)
		}
		login.Login, key = request.New, next
	}
	status, ok := s.syncHost(id, token)
	if !ok || status.Epoch != 4 || len(status.Queue) != 3 {
		t.Fatalf("sync: %+v %v", status, ok)
	}
	key, _ = proto.DecodeKey(first.Login, 32)
	for _, entry := range status.Queue {
		cipher, err := entry.RekeyCipher(key, "account", id)
		if err != nil {
			t.Fatal(err)
		}
		nonce, _ := proto.DecodeKey(entry.Nonce, 12)
		wrapped, _ := proto.DecodeKey(entry.Wrapped, 48)
		key, err = cipher.Open(nil, nonce, wrapped, entry.Transcript("account", id))
		if err != nil {
			t.Fatal(err)
		}
		for i := 0; i < 2; i++ {
			if err := s.acknowledgeHost(id, token, entry.ID, entry.Next); err != nil {
				t.Fatalf("acknowledgement: %v", err)
			}
		}
	}
	if status, _ := s.syncHost(id, token); len(status.Queue) != 0 || proto.EncodeKey(key) != login.Login {
		t.Fatal("computer did not catch up to the latest epoch")
	}
}

func TestConcurrentPasswordChangesAndSignIn(t *testing.T) {
	s, credential, _ := keyAccount(t)
	now := time.Now()
	first, _, err := s.createLogin(credential, "First", "", now, loginBinding{})
	if err != nil {
		t.Fatal(err)
	}
	second, _, err := s.createLogin(credential, "Second", "", now, loginBinding{})
	if err != nil {
		t.Fatal(err)
	}
	newKey := make([]byte, 32)
	newKey[0] = 2
	request := passwordChange{Current: credential.Login, New: proto.EncodeKey(newKey), Epoch: 1}
	var start sync.WaitGroup
	start.Add(1)
	results := make(chan error, 2)
	for _, browser := range []string{first.Login, second.Login} {
		go func() {
			start.Wait()
			_, err := s.changePassword("account", browser, request)
			results <- err
		}()
	}
	type attempt struct {
		binding loginBinding
		secret  string
		err     error
	}
	signedIn := make(chan attempt, 1)
	go func() {
		start.Wait()
		binding, secret, err := s.createLogin(credential, "Racing login", "", now, loginBinding{})
		signedIn <- attempt{binding, secret, err}
	}()
	start.Done()
	a, b := <-results, <-results
	if !(a == nil && errors.Is(b, errKeyConflict) || b == nil && errors.Is(a, errKeyConflict)) {
		t.Fatalf("expected one committed change, got %v and %v", a, b)
	}
	result := <-signedIn
	if result.err == nil {
		if s.loginOwner(result.binding.Login, result.secret, now.Unix()) != "" {
			t.Fatal("login racing the change survived")
		}
	} else if !errors.Is(result.err, errLoginProof) {
		t.Fatal(result.err)
	}
}

func TestResetLinkIsBoundToEpochAndClearsPendingUpdates(t *testing.T) {
	s, credential, _ := keyAccount(t)
	id := randomHex(16)
	s.Users[id] = s.Users["account"]
	delete(s.Users, "account")
	s.Users[id].Admin = true
	if err := s.saveLocked(); err != nil {
		t.Fatal(err)
	}
	now := time.Now()
	login, _, err := s.createLogin(credential, "Browser", "", now, loginBinding{})
	if err != nil {
		t.Fatal(err)
	}
	link, err := IssueAdminLink(s.path)
	if err != nil {
		t.Fatal(err)
	}
	code := setupCode(link)
	details, err := s.keySetupDetails(hashToken(code))
	if err != nil || details.Account != id || details.Epoch != 1 || details.Salt != s.Users[id].Salt {
		t.Fatalf("reset details: %+v, %v", details, err)
	}
	newKey := bytes.Repeat([]byte{2}, 32)
	request := passwordChange{Current: credential.Login, New: proto.EncodeKey(newKey), Epoch: 1}
	if _, err = s.changePassword(id, login.Login, request); err != nil {
		t.Fatal(err)
	}
	if _, _, _, err = s.redeemKeyLink(keySetupRequest{Code: code, Login: credential.Login}, "", "", now, loginBinding{}); !errors.Is(err, errAccountLink) {
		t.Fatalf("superseded link: %v", err)
	}
	credential.Login = request.New
	login, secret, err := s.createLogin(credential, "Browser", "", now, loginBinding{})
	if err != nil {
		t.Fatal(err)
	}
	host, token := randomHex(16), randomHex(32)
	if _, _, err = s.enrollHost(hostEnrollment{loginCredential: credential, ID: host, TokenHash: hashToken(token)}, "", now, false); err != nil {
		t.Fatal(err)
	}
	s.Hosts[host].KeyUpdates = []proto.KeyUpdate{{Kind: proto.UpdateSwitch, Epoch: 2}}
	link, err = IssueAdminLink(s.path)
	if err != nil {
		t.Fatal(err)
	}
	if state, _ := s.syncHost(host, token); state.Status != hostReady || len(state.Queue) != 1 {
		t.Fatalf("issuing a link affected the computer: %+v", state)
	}
	binding, _, revoked, err := s.redeemKeyLink(keySetupRequest{Code: setupCode(link), Login: proto.EncodeKey(bytes.Repeat([]byte{3}, 32))}, "", "", now, loginBinding{})
	if err != nil || binding.Epoch != 3 || !revoked.logins[login.Login] || !revoked.reset[host] {
		t.Fatalf("reset: %+v, %+v, %v", binding, revoked, err)
	}
	fresh := randomHex(16)
	credential.Login = proto.EncodeKey(bytes.Repeat([]byte{3}, 32))
	if _, _, err := s.enrollHost(hostEnrollment{loginCredential: credential, ID: fresh, TokenHash: hashToken(token)}, "", now, false); err != nil {
		t.Fatal(err)
	}
	if revoked.reset[fresh] {
		t.Fatal("a reset notification would latch a computer enrolled after the commit")
	}
	if state, _ := s.syncHost(host, token); state.Status != hostReset || len(state.Queue) != 0 {
		t.Fatalf("reset was not applied before the queue: %+v", state)
	}
	if s.loginOwner(login.Login, secret, now.Unix()) != "" {
		t.Fatal("reset retained the previous login")
	}
}

func TestScopedLogoutLeavesTheSharedCookieAlone(t *testing.T) {
	store, credential, _ := keyAccount(t)
	s := New(store, TURNConfig{}, nil, fstest.MapFS{})
	t.Cleanup(s.Shutdown)
	old, oldSecret, err := store.createLogin(credential, "Old", "", time.Now(), loginBinding{})
	if err != nil {
		t.Fatal(err)
	}
	store.Users["other"] = &User{Name: "other", Epoch: 1, Hash: loginHash(credential.Login)}
	credential.User = "other"
	newer, newSecret, err := store.createLogin(credential, "New", "", time.Now(), loginBinding{})
	if err != nil {
		t.Fatal(err)
	}
	for _, token := range []string{"", oldSecret, newer.LogoutToken, old.LogoutToken, old.LogoutToken} {
		body, err := json.Marshal(map[string]string{"login_id": old.Login, "logout_token": token})
		if err != nil {
			t.Fatal(err)
		}
		r := httptest.NewRequest(http.MethodPost, "https://deskway.example/api/logout", bytes.NewReader(body))
		r.Header.Set("Content-Type", "application/json")
		r.AddCookie(&http.Cookie{Name: sessionCookie, Value: newer.Login + "." + newSecret})
		w := httptest.NewRecorder()
		s.handleScopedLogout(w, r)
		if w.Code != http.StatusNoContent || w.Header().Get("Set-Cookie") != "" {
			t.Fatalf("logout: %d, %v", w.Code, w.Header())
		}
		if store.loginOwner(newer.Login, newSecret, time.Now().Unix()) == "" {
			t.Fatal("logout revoked the newer login")
		}
		if live := store.loginOwner(old.Login, oldSecret, time.Now().Unix()) != ""; live == (token == old.LogoutToken) {
			t.Fatal("logout did not require the old page's revocation handle")
		}
	}
	if store.loginOwner(old.Login, oldSecret, time.Now().Unix()) != "" {
		t.Fatal("scoped logout retained the old login")
	}
	r := httptest.NewRequest(http.MethodPost, "https://deskway.example/api/logout",
		strings.NewReader(fmt.Sprintf(`{"login_id":%q}`, newer.Login)))
	r.Header.Set("Content-Type", "application/json")
	r.AddCookie(&http.Cookie{Name: sessionCookie, Value: newer.Login + "." + newSecret})
	w := httptest.NewRecorder()
	s.handleScopedLogout(w, r)
	if w.Code != http.StatusNoContent || store.loginOwner(newer.Login, newSecret, time.Now().Unix()) != "" {
		t.Fatalf("exact cookie logout: %d", w.Code)
	}
}

func TestReplacementCookieRevokesDisplacedLogin(t *testing.T) {
	for _, crossAccount := range []bool{false, true} {
		name := "password login"
		if crossAccount {
			name = "member invitation"
		}
		t.Run(name, func(t *testing.T) {
			f := newFixture(t)
			browser := f.signedIn("me")
			oldTab := f.browser()
			serverURL := mustURL(f.srv.URL)
			oldTab.Jar.SetCookies(serverURL, browser.Jar.Cookies(serverURL))
			wantAccount := f.id("me")
			var result *http.Response
			if crossAccount {
				var link string
				wantAccount, link = f.create(browser, "friend")
				result = f.do(browser, "POST", "/api/setup", keySetupRequest{Code: setupCode(link), Login: testLogin})
			} else {
				result = f.login(browser)
			}
			want(t, "replacement cookie", result.StatusCode, http.StatusOK)
			var next loginBinding
			f.decode(result, &next)
			if next.Account != wantAccount {
				t.Fatalf("replacement account: %s, want %s", next.Account, wantAccount)
			}
			want(t, "displaced login is revoked", f.status(oldTab, "GET", "/api/me", nil), http.StatusUnauthorized)
			want(t, "replacement login remains live", f.status(browser, "GET", "/api/me", nil), http.StatusOK)
		})
	}
}

func TestAIApprovalCatchUpRemovalAndPasswordWithdrawal(t *testing.T) {
	s, credential, _ := keyAccount(t)
	now := time.Now()
	login, _, err := s.createLogin(credential, "Browser", "", now, loginBinding{})
	if err != nil {
		t.Fatal(err)
	}
	enroll := func() (string, string) {
		t.Helper()
		id, token := randomHex(16), randomHex(32)
		if _, _, err := s.enrollHost(hostEnrollment{loginCredential: credential, ID: id, TokenHash: hashToken(token)}, "", now, false); err != nil {
			t.Fatal(err)
		}
		return id, token
	}
	id := func(value byte) string { return proto.EncodeKey(bytes.Repeat([]byte{value}, 16)) }
	tag := proto.EncodeKey(bytes.Repeat([]byte{1}, 32))
	pending := func(value byte) (string, proto.AIApproval) {
		client := randomHex(16)
		key := &proto.BrowserKey{Cred: id(value + 1), Alg: -7, Key: setupTestKey.Key, Role: proto.RoleAI}
		s.Browsers[client] = &BrowserRecord{Owner: "account", Key: key, Role: proto.RoleAI, Created: now.Unix()}
		return client, proto.AIApproval{ID: id(value), AI: key.Cred, Key: key.Key, Epoch: 1, MAC: tag}
	}
	update := func(a proto.AIApproval, number byte, kind string) proto.KeyUpdate {
		u := proto.KeyUpdate{Kind: kind, ID: id(number), Epoch: 1, AI: a.AI, Grant: a.ID, MAC: tag}
		if kind == proto.UpdateGrant {
			u.Key = a.Key
		}
		return u
	}
	first, firstToken := enroll()
	client, approval := pending(1)
	grant := update(approval, 3, proto.UpdateGrant)
	changes := grantChanges{Epoch: 1, Updates: map[string]proto.KeyUpdate{first: grant}}
	if err := s.approveKeyClient("account", login.Login, client, approval, changes, now); err != nil {
		t.Fatal(err)
	}
	if list := s.keyApprovals("account"); len(list) != 1 || list[0] != approval {
		t.Fatalf("approved records: %+v", list)
	}
	if status, _ := s.syncHost(first, firstToken); len(status.Grants) != 1 || len(status.Queue) != 1 {
		t.Fatalf("approval did not commit with its grant: %+v", status)
	}
	later, laterToken := enroll()
	// The first response may have been lost, and the refreshed plan now has another computer.
	if err := s.approveKeyClient("account", login.Login, client, approval,
		grantChanges{Epoch: 1, Updates: map[string]proto.KeyUpdate{first: grant, later: grant}}, now); err != nil {
		t.Fatalf("retry committed approval: %v", err)
	}
	sw := proto.KeyUpdate{Kind: proto.UpdateSwitch, ID: id(4), Epoch: 1, Device: later, Allow: true, Level: proto.LevelFull, Browser: true, Counter: 1, MAC: tag}
	if err := s.setKeySwitch("account", login.Login, later, []proto.KeyUpdate{grant}, sw); err != nil {
		t.Fatal(err)
	}
	if status, _ := s.syncHost(later, laterToken); len(status.Queue) != 2 || status.Queue[0] != grant || status.Queue[1] != sw {
		t.Fatalf("catch-up: %+v", status)
	}
	removed := grantChanges{Epoch: 1, Updates: map[string]proto.KeyUpdate{
		first: update(approval, 5, proto.UpdateRemove), later: update(approval, 6, proto.UpdateRemove),
	}}
	if _, _, err := s.removeKeyClient("account", login.Login, client, removed); err != nil {
		t.Fatal(err)
	}
	if status, _ := s.syncHost(later, laterToken); len(status.Grants) != 0 || len(status.Queue) != 3 || status.Queue[2].Kind != proto.UpdateRemove {
		t.Fatalf("removal: %+v", status)
	}
	sw.Counter++
	if err := s.setKeySwitch("account", login.Login, later, []proto.KeyUpdate{grant}, sw); !errors.Is(err, errKeyUpdate) {
		t.Fatalf("removed grant was restored: %v", err)
	}
	client, approval = pending(7)
	changes.Updates = map[string]proto.KeyUpdate{first: update(approval, 9, proto.UpdateGrant), later: update(approval, 10, proto.UpdateGrant)}
	if err := s.approveKeyClient("account", login.Login, client, approval, changes, now); err != nil {
		t.Fatal(err)
	}
	s.MCPGrants = map[string]*mcpGrant{"remote": {User: "account", Browser: client}}
	plan := s.rekeyPlan("account")
	password := passwordChange{Current: credential.Login, New: tag, Epoch: 1, Computers: plan.Computers, Updates: map[string]proto.KeyUpdate{}}
	for i, host := range plan.Computers {
		password.Updates[host.ID] = proto.KeyUpdate{
			Kind: proto.UpdateRekey, ID: id(byte(i + 11)), Epoch: 1, Next: 2,
			Nonce: proto.EncodeKey(make([]byte, 12)), Wrapped: proto.EncodeKey(make([]byte, 48)),
		}
	}
	ended, err := s.changePassword("account", login.Login, password)
	if err != nil || !ended.logins[client] || len(ended.profiles) != 1 || len(s.keyApprovals("account")) != 0 || len(s.MCPGrants) != 0 {
		t.Fatalf("password change did not withdraw AI: %+v, %v", ended, err)
	}
}
