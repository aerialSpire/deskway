package server

import (
	"bufio"
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"encoding/pem"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"deskway/internal/proto"
)

const testMCPIssuer = "https://desk.example"
const testMCPRedirect = "http://127.0.0.1:3000/callback"
const testMCPVerifier = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789"

type testMCPGateway struct {
	calls, stopped []string
}

func (*testMCPGateway) close()                {}
func (g *testMCPGateway) stop(profile string) { g.stopped = append(g.stopped, profile) }
func (g *testMCPGateway) forward(w http.ResponseWriter, r *http.Request, profile string, allowed func() bool) {
	if !allowed() {
		return
	}
	if r.Method == http.MethodGet {
		w.WriteHeader(http.StatusMethodNotAllowed)
		return
	}
	var message struct {
		ID     json.RawMessage
		Method string
		Params struct{ Name string }
	}
	_ = json.NewDecoder(r.Body).Decode(&message)
	g.calls = append(g.calls, profile)
	result := json.RawMessage(`{"tools":[{"name":"computers","inputSchema":{"type":"object"}}]}`)
	switch message.Method {
	case "initialize":
		result = json.RawMessage(`{"protocolVersion":"2025-11-25","capabilities":{"tools":{}},"serverInfo":{"name":"test","version":"1"}}`)
	case "notifications/initialized":
		w.WriteHeader(http.StatusAccepted)
		return
	case "tools/call":
		result = json.RawMessage(`{"content":[{"type":"text","text":"hello from Deskway"}]}`)
		if message.Params.Name == "computers" {
			result = json.RawMessage(`{"content":[],"structuredContent":{"result":[{"name":"Test computer"}]}}`)
		}
	}
	writeJSON(w, map[string]any{"jsonrpc": "2.0", "id": message.ID, "result": result})
}

func testMCPFixture(t *testing.T) (*fixture, *testMCPGateway) {
	t.Helper()
	gateway := &testMCPGateway{}
	f := newHTTPFixture(t, func(s *Server) {
		m, err := newRemoteMCP(testMCPIssuer)
		if err != nil {
			t.Fatal(err)
		}
		m.gateways = gateway
		m.prepare = func(_ context.Context, profile, _, name string) (mcpPrepared, error) {
			return mcpPrepared{Profile: profile, ID: randomHex(32),
				Device: proto.BrowserKey{Cred: randomHex(16), Alg: -7, Key: "application-key", Name: name, Role: proto.RoleAI}}, nil
		}
		m.finish = func(context.Context, string) error { return nil }
		s.mcp = m
	}, httptest.NewTLSServer)
	return f, gateway
}

func (f *fixture) mcpRequest(c *http.Client, method, path, content, body string, headers map[string]string) *http.Response {
	f.t.Helper()
	req, err := http.NewRequest(method, f.srv.URL+path, strings.NewReader(body))
	if err != nil {
		f.t.Fatal(err)
	}
	if content != "" {
		req.Header.Set("Content-Type", content)
	}
	for name, value := range headers {
		req.Header.Set(name, value)
	}
	res, err := c.Do(req)
	if err != nil {
		f.t.Fatal(err)
	}
	f.t.Cleanup(func() { res.Body.Close() })
	return res
}

func mcpJSON[T any](t *testing.T, res *http.Response, status int) T {
	t.Helper()
	defer res.Body.Close()
	want(t, res.Request.URL.Path, res.StatusCode, status)
	var v T
	if err := json.NewDecoder(res.Body).Decode(&v); err != nil {
		t.Fatal(err)
	}
	return v
}

func wantMCPError(t *testing.T, res *http.Response, status int, code string) {
	t.Helper()
	if body := mcpJSON[map[string]string](t, res, status); body["error"] != code {
		t.Fatalf("want error %s, got %v", code, body)
	}
}

func mcpRegistrationBody(method string) string {
	b, _ := json.Marshal(mcpClient{Name: "Example application", Redirects: []string{testMCPRedirect},
		Method: method, Grants: []string{"authorization_code", "refresh_token"}})
	return string(b)
}

func (f *fixture) registerMCPForTest(method string) map[string]any {
	return mcpJSON[map[string]any](f.t, f.mcpRequest(f.browser(), "POST", mcpRegisterPath, "application/json", mcpRegistrationBody(method), nil), 201)
}

func mcpAuthorizationQuery(client, resource string) url.Values {
	digest := sha256.Sum256([]byte(testMCPVerifier))
	return url.Values{"client_id": {client}, "redirect_uri": {testMCPRedirect}, "state": {"caller state"},
		"response_type": {"code"}, "code_challenge_method": {"S256"}, "resource": {resource},
		"code_challenge": {base64.RawURLEncoding.EncodeToString(digest[:])}}
}

func TestMCPSignInLossSurvivesAFailedStateWrite(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "state.json")
	profile := strings.Repeat("a", 24)
	store := &Store{
		path:      path,
		Browsers:  map[string]*BrowserRecord{"device": {Owner: "owner"}},
		MCPGrants: map[string]*mcpGrant{profile: {Browser: "device"}},
	}
	if err := store.saveLocked(); err != nil {
		t.Fatal(err)
	}
	store.path = filepath.Join(path, "blocked")
	if err := store.mcpLoseSignIn(profile); err == nil {
		t.Fatal("expected the state write to fail")
	}
	if store.mcpHasProfile(profile) || store.Browsers["device"] != nil {
		t.Fatal("failed write restored the signed-out profile")
	}
	store.path = path
	if err := store.saveLocked(); err != nil {
		t.Fatal(err)
	}
	raw, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	var saved Store
	if err := json.Unmarshal(raw, &saved); err != nil {
		t.Fatal(err)
	}
	if saved.mcpHasProfile(profile) || saved.Browsers["device"] != nil {
		t.Fatal("successful write saved the signed-out profile")
	}
}

func TestMCPDiscoveryAndRateLimit(t *testing.T) {
	f, _ := testMCPFixture(t)
	c := f.browser()
	for _, test := range []struct{ path, field, value string }{
		{mcpResourceMetadata, "resource", testMCPIssuer + "/mcp"},
		{"/.well-known/oauth-protected-resource", "resource", testMCPIssuer + "/mcp"},
		{mcpIssuerMetadata, "issuer", testMCPIssuer},
	} {
		t.Run(test.path, func(t *testing.T) {
			doc := mcpJSON[map[string]any](t, f.do(c, "GET", test.path, nil), 200)
			if doc[test.field] != test.value {
				t.Fatal(doc)
			}
			if test.field == "resource" {
				servers := doc["authorization_servers"].([]any)
				if len(servers) != 1 || servers[0] != testMCPIssuer {
					t.Fatal(doc)
				}
			} else if doc["authorization_response_iss_parameter_supported"] != true ||
				doc["client_id_metadata_document_supported"] != true || doc["token_endpoint"] != testMCPIssuer+mcpTokenPath {
				t.Fatal(doc)
			}
		})
	}
	for _, test := range []struct{ token, suffix string }{{"", ""}, {"invalid", `, error="invalid_token"`}} {
		headers := map[string]string{}
		if test.token != "" {
			headers["Authorization"] = "Bearer " + test.token
		}
		r := f.mcpRequest(c, "POST", "/mcp", "", "", headers)
		want(t, "protected resource", r.StatusCode, 401)
		if got := r.Header.Get("WWW-Authenticate"); got != `Bearer resource_metadata="`+testMCPIssuer+mcpResourceMetadata+`"`+test.suffix {
			t.Fatal(got)
		}
	}
	for i := range 13 {
		r := f.mcpRequest(c, "POST", mcpRegisterPath, "application/json", mcpRegistrationBody("none"), nil)
		status := 201
		if i == 12 {
			status = 429
			if r.Header.Get("Retry-After") == "" {
				t.Fatal("missing Retry-After")
			}
		}
		want(t, "registration", r.StatusCode, status)
		r.Body.Close()
	}
}

func TestMCPDisabled(t *testing.T) {
	f := newFixture(t)
	c := f.browser()
	for _, route := range []struct{ method, path string }{
		{"GET", "/mcp"}, {"GET", mcpResourceMetadata}, {"GET", mcpIssuerMetadata},
		{"GET", mcpAuthorizePath}, {"GET", mcpApprovalPath},
		{"POST", mcpRegisterPath}, {"POST", mcpTokenPath},
	} {
		if status := f.status(c, route.method, route.path, nil); status != 404 && status != 405 {
			t.Errorf("%s %s: got %d", route.method, route.path, status)
		}
	}
	want(t, "remote progress needs a session", f.status(c, "GET", "/api/ai/remote", nil), 401)
	doc := mcpJSON[map[string]*mcpProgress](t, f.do(f.signedIn("me"), "GET", "/api/ai/remote", nil), 200)
	if p, ok := doc["progress"]; !ok || p != nil {
		t.Fatal(doc)
	}
}

func TestMCPAuthorizationErrors(t *testing.T) {
	f, _ := testMCPFixture(t)
	c := f.browser()
	reg := f.registerMCPForTest("none")
	for _, test := range []struct{ field, value, code, description string }{
		{"client_id", "unknown", "invalid_client", "client_id is unknown or expired. Register the client again."},
		{"client_id", "https://app.example/client.json", "invalid_client", mcpUnusableDocument},
		{"redirect_uri", "https://another.example/callback", "invalid_request", "redirect_uri is not registered for this client"},
		{"response_type", "token", "unsupported_response_type", "response_type must be code"},
		{"response_type", "", "invalid_request", "response_type must be code"},
		{"code_challenge_method", "plain", "invalid_request", "code_challenge must be an S256 challenge"},
		{"code_challenge", "short", "invalid_request", "code_challenge must be an S256 challenge"},
		{"resource", "", "invalid_target", "resource must be " + f.s.mcp.resource},
		{"resource", "https://other.example/mcp", "invalid_target", "resource must be " + f.s.mcp.resource},
		{"scope", "other", "invalid_scope", "omit the scope parameter"},
		{"state", "invalid\nstate", "invalid_request", ""},
	} {
		t.Run(test.field+" "+test.value, func(t *testing.T) {
			q := mcpAuthorizationQuery(reg["client_id"].(string), f.s.mcp.resource)
			q.Set(test.field, test.value)
			r := f.do(c, "GET", mcpAuthorizePath+"?"+q.Encode(), nil)
			if body := mcpJSON[map[string]string](t, r, 400); body["error"] != test.code ||
				body["error_description"] != test.description || r.Header.Get("Location") != "" {
				t.Fatal(body, r.Header.Get("Location"))
			}
		})
	}
	for _, field := range []string{"resource", "unrecognized"} {
		q := mcpAuthorizationQuery(reg["client_id"].(string), f.s.mcp.resource)
		q[field] = []string{"one", "two"}
		body := mcpJSON[map[string]string](t, f.do(c, "GET", mcpAuthorizePath+"?"+q.Encode(), nil), 400)
		description := ""
		if field == "resource" {
			description = `parameter "resource" is sent more than once`
		}
		if body["error"] != "invalid_request" || body["error_description"] != description {
			t.Fatal(body)
		}
	}
}

type mcpTestGrant struct {
	Approval proto.AIApproval
	grantChanges
}

type mcpTestApprover struct {
	*fixture
	owner *http.Client
}

func (f *fixture) mcpApprover(user string) mcpTestApprover {
	return mcpTestApprover{f, f.signedIn(user)}
}

func (a mcpTestApprover) request(id string) string {
	a.t.Helper()
	r := a.do(a.browser(), "GET", mcpAuthorizePath+"?"+mcpAuthorizationQuery(id, a.s.mcp.resource).Encode(), nil)
	want(a.t, "authorization request", r.StatusCode, 303)
	root := mustURL(r.Header.Get("Location"))
	request := root.Query().Get("mcp")
	if root.Path != "/" || request == "" {
		a.t.Fatalf("approval did not open at the web root: %s", root)
	}
	return request
}

func (a mcpTestApprover) open(id string) string {
	a.t.Helper()
	request := a.request(id)
	doc := mcpJSON[map[string]any](a.t, a.do(a.owner, "GET", mcpApprovalPath+"?request="+request, nil), 200)
	if doc["callback"] != "127.0.0.1:3000" || doc["canApprove"] != true || doc["signedIn"] != true {
		a.t.Fatal(doc)
	}
	return request
}

func (a mcpTestApprover) progress(stage, code string) mcpProgress {
	a.t.Helper()
	doc := mcpJSON[map[string]*mcpProgress](a.t, a.do(a.owner, "GET", "/api/ai/remote", nil), 200)
	p := doc["progress"]
	if p == nil || p.Stage != stage || p.Error != code {
		a.t.Fatalf("want progress %s (%s), got %+v", stage, code, p)
	}
	return *p
}

func (a mcpTestApprover) approval(c *http.Client, request, action string, proof *mcpTestGrant) *http.Response {
	a.t.Helper()
	b, _ := json.Marshal(map[string]any{"request": request, "action": action, "grant": proof})
	return a.mcpRequest(c, "POST", mcpApprovalPath, "application/json", string(b), map[string]string{"Origin": a.s.mcp.issuer})
}

func (a mcpTestApprover) prepare(request string) mcpPrepared {
	a.t.Helper()
	return mcpJSON[mcpPrepared](a.t, a.approval(a.owner, request, "prepare", nil), 200)
}

func (a mcpTestApprover) proof(d mcpPrepared, _ int64) *mcpTestGrant {
	a.t.Helper()
	id, _ := hex.DecodeString(randomHex(16))
	return &mcpTestGrant{
		Approval: proto.AIApproval{ID: proto.EncodeKey(id), AI: d.Device.Cred, Key: d.Device.Key,
			Epoch: 1, MAC: proto.EncodeKey(make([]byte, 32))},
		grantChanges: grantChanges{Epoch: 1, Updates: map[string]proto.KeyUpdate{}},
	}
}

func (a mcpTestApprover) code(request string, proof *mcpTestGrant) string {
	a.t.Helper()
	result := mcpJSON[map[string]string](a.t, a.approval(a.owner, request, "approve", proof), 200)
	callback := mustURL(result["redirect"]).Query()
	if callback.Get("iss") != testMCPIssuer || callback.Get("state") != "caller state" || callback.Get("code") == "" {
		a.t.Fatal(callback)
	}
	return callback.Get("code")
}

func (a mcpTestApprover) issue(id string) (string, mcpPrepared) {
	a.t.Helper()
	request := a.open(id)
	d := a.prepare(request)
	return a.code(request, a.proof(d, max(time.Now().Unix(), d.Endorsed+1))), d
}

func TestMCPConsentRetriesWithNewComputerGrantPlan(t *testing.T) {
	f, _ := testMCPFixture(t)
	a := f.mcpApprover("me")
	client := f.registerMCPForTest("none")["client_id"].(string)
	code, stale := a.issue(client)
	f.s.store.putDevice("new-computer", &DeviceRecord{Owner: f.id("me"), KeyStatus: hostReady, KeyEpoch: 1})
	redeem := func(code string) *http.Response {
		q := url.Values{"grant_type": {"authorization_code"}, "client_id": {client}, "resource": {f.s.mcp.resource},
			"code": {code}, "redirect_uri": {testMCPRedirect}, "code_verifier": {testMCPVerifier}}
		return f.mcpRequest(f.browser(), "POST", mcpTokenPath, "application/x-www-form-urlencoded", q.Encode(), nil)
	}
	wantMCPError(t, redeem(code), 400, "invalid_grant")
	retry := a.open(client)
	fresh := a.prepare(retry)
	if fresh.Existing || fresh.Device.Cred == stale.Device.Cred {
		t.Fatalf("retry reused the stale pending approval: %+v", fresh)
	}
	proof := a.proof(fresh, time.Now().Unix())
	proof.Updates["new-computer"] = proto.KeyUpdate{
		ID: proof.Approval.ID, Kind: proto.UpdateGrant, Epoch: proof.Approval.Epoch, AI: proof.Approval.AI,
		Grant: proof.Approval.ID, Key: proof.Approval.Key, MAC: proof.Approval.MAC,
	}
	mcpJSON[mcpTokenResponse](t, redeem(a.code(retry, proof)), 200)
}

func TestMCPConsentReplacesPendingApprovalAfterApproverIsRevoked(t *testing.T) {
	f, gateway := testMCPFixture(t)
	old, current := f.mcpApprover("me"), f.mcpApprover("me")
	client := f.registerMCPForTest("none")["client_id"].(string)
	code, stale := old.issue(client)
	login := mcpJSON[loginBinding](t, f.do(old.owner, "GET", "/api/me", nil), 200)
	want(t, "remove approving login", f.status(current.owner, "DELETE", "/api/browsers/"+login.Login, nil), 204)
	redeem := func(code string) *http.Response {
		q := url.Values{"grant_type": {"authorization_code"}, "client_id": {client}, "resource": {f.s.mcp.resource},
			"code": {code}, "redirect_uri": {testMCPRedirect}, "code_verifier": {testMCPVerifier}}
		return f.mcpRequest(f.browser(), "POST", mcpTokenPath, "application/x-www-form-urlencoded", q.Encode(), nil)
	}
	wantMCPError(t, redeem(code), 400, "invalid_grant")
	freshCode, fresh := current.issue(client)
	profile := mcpTokenProfile(code)
	if fresh.Device.Cred == stale.Device.Cred || f.s.store.mcpHasProfile(profile) ||
		len(gateway.stopped) != 1 || gateway.stopped[0] != f.s.mcpProfilePath(profile) {
		t.Fatalf("stale approval still in use: %+v, stopped %v", fresh, gateway.stopped)
	}
	mcpJSON[mcpTokenResponse](t, redeem(freshCode), 200)
}

func TestMCPApprovalAndRevocation(t *testing.T) {
	f, gateway := testMCPFixture(t)
	a := f.mcpApprover("me")
	owner, public := a.owner, f.browser()
	exchange := func(q url.Values) *http.Response {
		return f.mcpRequest(public, "POST", mcpTokenPath, "application/x-www-form-urlencoded", q.Encode(),
			map[string]string{"User-Agent": "Test\t  MCP " + strings.Repeat("a", 140)})
	}
	redeem := func(id, code, verifier string) *http.Response {
		return exchange(url.Values{"grant_type": {"authorization_code"}, "client_id": {id}, "resource": {f.s.mcp.resource},
			"code": {code}, "redirect_uri": {testMCPRedirect}, "code_verifier": {verifier}})
	}
	refresh := func(id, token string) *http.Response {
		return exchange(url.Values{"grant_type": {"refresh_token"}, "client_id": {id}, "resource": {f.s.mcp.resource}, "refresh_token": {token}})
	}
	use := func(token string, status int) {
		want(t, "MCP call", f.mcpRequest(public, "POST", "/mcp", "application/json", "{}", map[string]string{"Authorization": "Bearer " + token}).StatusCode, status)
	}
	id := f.registerMCPForTest("none")["client_id"].(string)
	other := f.registerMCPForTest("none")["client_id"].(string)
	request := a.request(id)
	approval := mcpApprovalPath + "?request=" + request
	doc := mcpJSON[map[string]any](t, f.do(public, "GET", approval, nil), 200)
	if doc["signedIn"] != false || doc["canApprove"] != false ||
		mcpJSON[map[string]*mcpProgress](t, f.do(owner, "GET", "/api/ai/remote", nil), 200)["progress"] != nil {
		t.Fatal("unsigned approval visit recorded progress", doc)
	}
	untrusted := f.browser()
	doc = mcpJSON[map[string]any](t, f.do(untrusted, "GET", approval, nil), 200)
	if doc["signedIn"] != false || doc["canApprove"] != false {
		t.Fatal(doc)
	}
	mcpJSON[map[string]any](t, f.do(owner, "GET", approval+"&bind=0", nil), 200)
	waiting := a.progress("waiting_approval", "")
	if p := f.s.mcp.readProgress(f.id("me"), time.Unix(waiting.RequestUntil, 0)); p.Stage != "request_expired" {
		t.Fatal(p)
	}
	wantMCPError(t, a.approval(untrusted, request, "prepare", nil), 403, "untrusted_browser")
	// A trusted browser without its local key can read the page without binding the approval.
	withoutKey := f.mcpApprover("me")
	mcpJSON[map[string]any](t, f.do(withoutKey.owner, "GET", approval+"&bind=0", nil), 200)
	mcpJSON[map[string]any](t, f.do(owner, "GET", approval, nil), 200)
	wantMCPError(t, f.do(withoutKey.owner, "GET", approval, nil), 404, "other_browser")
	wantMCPError(t, f.mcpRequest(owner, "POST", mcpApprovalPath, "application/json",
		fmt.Sprintf(`{"request":%q,"action":"cancel"}`, request), nil), 403, "invalid_origin")
	a.progress("failed", "invalid_origin")
	cancel := mcpJSON[map[string]string](t, a.approval(owner, request, "cancel", nil), 200)
	if callback := mustURL(cancel["redirect"]).Query(); callback.Get("error") != "access_denied" || callback.Get("iss") != testMCPIssuer {
		t.Fatal(callback)
	}
	a.progress("cancelled", "")
	wantMCPError(t, f.do(owner, "GET", approval, nil), 404, "request_expired")
	firstRequest := a.open(id)
	firstDevice := a.prepare(firstRequest)
	replayed := a.proof(firstDevice, time.Now().Unix())
	code := a.code(firstRequest, replayed)
	approved := a.progress("approved", "")
	if approved.CodeUntil-approved.Updated != 120 {
		t.Fatal(approved)
	}
	if p := f.s.mcp.readProgress(f.id("me"), time.Unix(approved.CodeUntil, 0)); p.Stage != "code_expired" {
		t.Fatal(p)
	}
	key := firstDevice.Device
	secondRequest := a.open(id)
	same := a.prepare(secondRequest)
	if same.Device != key {
		t.Fatal("two unredeemed approvals use different device keys")
	}
	want(t, "replayed endorsement", a.approval(owner, secondRequest, "approve", replayed).StatusCode, 403)
	anotherCode, _ := a.issue(id)
	invalidGrant := mcpJSON[map[string]string](t, redeem(id, code, strings.Repeat("a", 43)), 400)
	if invalidGrant["error"] != "invalid_grant" || invalidGrant["error_description"] == "" {
		t.Fatal(invalidGrant)
	}
	a.progress("approved", "invalid_grant")
	first := mcpJSON[mcpTokenResponse](t, redeem(id, code, testMCPVerifier), 200)
	issued := a.progress("token_issued", "")
	if issued.ClientAgent != "Test MCP "+strings.Repeat("a", 111) {
		t.Fatal(issued)
	}
	use(first.Access, 200)
	a.progress("connected", "")
	progressJSON := mcpJSON[map[string]map[string]any](t, f.do(owner, "GET", "/api/ai/remote", nil), 200)["progress"]
	fields := map[string]bool{"name": true, "callback": true, "loopback": true, "stage": true, "client_agent": true,
		"started": true, "updated": true, "code_until": true, "request_until": true}
	if len(progressJSON) != len(fields) || progressJSON["callback"] != "127.0.0.1:3000" || progressJSON["loopback"] != true {
		t.Fatal(progressJSON)
	}
	for key := range progressJSON {
		if !fields[key] {
			t.Fatal(key)
		}
	}
	raw, _ := json.Marshal(progressJSON)
	for _, secret := range []string{firstRequest, code, first.Access, first.Refresh, "caller state", "/callback", "application-key"} {
		if strings.Contains(string(raw), secret) {
			t.Fatal("secret in progress response")
		}
	}
	if mcpJSON[map[string]*mcpProgress](t, f.do(f.signedIn("other"), "GET", "/api/ai/remote", nil), 200)["progress"] != nil {
		t.Fatal("remote progress visible to another account")
	}
	for _, test := range []struct {
		resource string
		now      time.Time
	}{
		{"https://other.example/mcp", time.Now()},
		{f.s.mcp.resource, time.Now().Add(mcpAccessTTL)},
	} {
		profile := f.s.store.mcpAccess(first.Access, test.resource, test.now)
		if profile != "" {
			t.Fatal("wrong audience or expired access token was accepted")
		}
	}
	another := mcpJSON[mcpTokenResponse](t, redeem(id, anotherCode, testMCPVerifier), 200)
	use(another.Access, 200)
	use(first.Access, 200)
	oldRequest := a.open(id)
	a.prepare(oldRequest)
	want(t, "older endorsement on the published grant", a.approval(owner, oldRequest, "approve", replayed).StatusCode, 403)
	rotated := mcpJSON[mcpTokenResponse](t, refresh(id, first.Refresh), 200)
	use(rotated.Access, 200)
	want(t, "refresh token reuse", refresh(id, first.Refresh).StatusCode, 400)
	use(rotated.Access, 401)
	want(t, "family revoked", refresh(id, rotated.Refresh).StatusCode, 400)
	use(another.Access, 200)
	code, _ = a.issue(id)
	first = mcpJSON[mcpTokenResponse](t, redeem(id, code, testMCPVerifier), 200)
	want(t, "code reuse", redeem(id, code, testMCPVerifier).StatusCode, 400)
	use(first.Access, 401)
	code, _ = a.issue(id)
	first = mcpJSON[mcpTokenResponse](t, redeem(id, code, testMCPVerifier), 200)
	code, second := a.issue(other)
	if key.Cred == second.Device.Cred {
		t.Fatal("applications share an identity")
	}
	otherTokens := mcpJSON[mcpTokenResponse](t, redeem(other, code, testMCPVerifier), 200)
	rows := mcpJSON[[]struct {
		ID     string
		Remote bool `json:"remote_mcp"`
		Device proto.BrowserKey
	}](t, f.do(owner, "GET", "/api/devices", nil), 200)
	var deviceID string
	for _, row := range rows {
		if row.Device.Cred == key.Cred && row.Remote {
			deviceID = row.ID
		}
	}
	if deviceID == "" {
		t.Fatal("remote AI client missing from My devices")
	}
	want(t, "remove", f.status(owner, "DELETE", "/api/browsers/"+deviceID, grantChanges{Epoch: 1, Updates: map[string]proto.KeyUpdate{}}), 204)
	use(first.Access, 401)
	use(another.Access, 401)
	use(otherTokens.Access, 200)
	var saved Store
	if raw, err := os.ReadFile(f.data); err != nil || json.Unmarshal(raw, &saved) != nil {
		t.Fatal("cannot read saved state", err)
	}
	if saved.Browsers[deviceID] != nil || saved.MCPGrants[mcpTokenProfile(first.Access)] != nil {
		t.Fatal("removed identity remains in saved state")
	}
	if len(gateway.stopped) != 1 || gateway.stopped[0] == gateway.calls[len(gateway.calls)-1] {
		t.Fatal("removal stopped the wrong profile")
	}
}

func mcpTestTLS(t *testing.T, f *fixture) (*httptest.Server, string) {
	t.Helper()
	server := httptest.NewUnstartedServer(nil)
	f.s.mcp.issuer = "https://" + server.Listener.Addr().String()
	f.s.mcp.resource = f.s.mcp.issuer + mcpResourcePath
	server.Config.Handler = f.s.Handler()
	server.StartTLS()
	t.Cleanup(server.Close)
	cert := filepath.Join(t.TempDir(), "tls.pem")
	if err := os.WriteFile(cert, pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: server.Certificate().Raw}), 0600); err != nil {
		t.Fatal(err)
	}
	return server, cert
}

func TestMCPCheckScript(t *testing.T) {
	node, err := exec.LookPath("node")
	if err != nil {
		t.Skip("Node.js is required to run the MCP check script")
	}
	f, _ := testMCPFixture(t)
	a := f.mcpApprover("me")
	server, cert := mcpTestTLS(t, f)
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, node, "../../scripts/check-mcp.mjs", server.URL+mcpResourcePath, "--refresh")
	cmd.Env = append(cmd.Environ(), "NODE_EXTRA_CA_CERTS="+cert)
	var stderr bytes.Buffer
	cmd.Stderr = &stderr
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		t.Fatal(err)
	}
	if err := cmd.Start(); err != nil {
		t.Fatal(err)
	}
	waited := false
	defer func() {
		if !waited {
			cancel()
			_ = cmd.Wait()
		}
	}()
	browser := &http.Client{Transport: server.Client().Transport, Timeout: 5 * time.Second,
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	var output strings.Builder
	lines := bufio.NewScanner(stdout)
	for lines.Scan() {
		line := lines.Text()
		fmt.Fprintln(&output, line)
		if raw, ok := strings.CutPrefix(line, "Authorization URL: "); ok {
			auth := mustURL(raw)
			if auth.Scheme+"://"+auth.Host+auth.Path != server.URL+mcpAuthorizePath {
				t.Fatal("unexpected authorization endpoint")
			}
			r, err := browser.Get(raw)
			if err != nil {
				t.Fatal(err)
			}
			r.Body.Close()
			want(t, "authorization request", r.StatusCode, 303)
			request := mustURL(r.Header.Get("Location")).Query().Get("mcp")
			want(t, "approval page", a.status(a.owner, "GET", mcpApprovalPath+"?request="+request, nil), 200)
			d := a.prepare(request)
			proof := a.proof(d, max(time.Now().Unix(), d.Endorsed+1))
			callback := mcpJSON[map[string]string](t, a.approval(a.owner, request, "approve", proof), 200)
			res, err := browser.Get(callback["redirect"])
			if err != nil {
				t.Fatal(err)
			}
			res.Body.Close()
			want(t, "loopback callback", res.StatusCode, 200)
		}
	}
	if err := lines.Err(); err != nil {
		t.Fatal(err)
	}
	err = cmd.Wait()
	waited = true
	if err != nil {
		t.Fatalf("%v\n%s%s", err, output.String(), stderr.String())
	}
	for _, line := range []string{
		"PASS MCP initialize and notifications/initialized",
		`Computers: "Test computer"`,
		"PASS OAuth refresh token reuse (invalid_grant)",
		"Deskway MCP check is in My devices. You can remove it there.",
	} {
		if !strings.Contains(output.String(), line) {
			t.Errorf("missing %q in output:\n%s", line, output.String())
		}
	}
}

// Optional because the SDK is an external test runner, rather than a server dependency.
func TestMCPOfficialSDK(t *testing.T) {
	dir := os.Getenv("DESKWAY_MCP_SDK")
	if dir == "" {
		t.Skip("set DESKWAY_MCP_SDK to an installed @modelcontextprotocol/sdk directory")
	}
	f, _ := testMCPFixture(t)
	owner := f.signedIn("me")
	server, cert := mcpTestTLS(t, f)
	var cookies []string
	for _, c := range owner.Jar.Cookies(mustURL(f.srv.URL)) {
		cookies = append(cookies, c.String())
	}
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, "node", "testdata/mcp_sdk.mjs", dir, server.URL)
	cmd.Env = append(cmd.Environ(), "NODE_EXTRA_CA_CERTS="+cert, "DESKWAY_MCP_TEST_COOKIE="+strings.Join(cookies, "; "))
	out, err := cmd.CombinedOutput()
	if err != nil {
		t.Fatalf("%v\n%s", err, out)
	}
	t.Logf("%s", out)
}
func TestMCPApprovalCleanup(t *testing.T) {
	f, gateway := testMCPFixture(t)
	a := f.mcpApprover("me")
	store := f.s.store
	id := f.registerMCPForTest("none")["client_id"].(string)
	root := f.s.mcpProfileRoot()
	if err := os.Mkdir(root, 0700); err != nil {
		t.Fatal(err)
	}
	m := f.s.mcp
	prepare := m.prepare
	m.prepare = func(ctx context.Context, profile, user, name string) (mcpPrepared, error) {
		if err := os.Mkdir(f.s.mcpProfilePath(profile), 0700); err != nil {
			return mcpPrepared{}, err
		}
		return prepare(ctx, profile, user, name)
	}
	for _, test := range []string{"cancel", "invalid signature", "CLI sign-in fails", "request expires", "code expires"} {
		t.Run(test, func(t *testing.T) {
			request := a.open(id)
			d := a.prepare(request)
			m.mu.Lock()
			prepared := m.requests[request].Prepared
			m.mu.Unlock()
			m.finish = func(context.Context, string) error {
				if store.mcpPreparedLogin(prepared.ID) == nil || store.SignedInOwner(prepared.ID) != "" {
					t.Error("the endorsed key must be available for CLI sign-in only")
				}
				if test == "CLI sign-in fails" {
					wantMCPError(t, a.approval(a.owner, request, "prepare", nil), 409, "busy")
					return errors.New("CLI could not sign in")
				}
				return nil
			}
			proof := a.proof(d, time.Now().Unix())
			switch test {
			case "cancel":
				want(t, test, a.approval(a.owner, request, "cancel", nil).StatusCode, 200)
			case "invalid signature":
				proof.Approval.MAC = "bad"
				want(t, test, a.approval(a.owner, request, "approve", proof).StatusCode, 403)
			case "CLI sign-in fails":
				body := mcpJSON[map[string]string](t, a.approval(a.owner, request, "approve", proof), 503)
				if body["error"] != "server_error" {
					t.Fatal(body)
				}
				a.progress("failed", "server_error")
				if _, err := os.Stat(f.s.mcpProfilePath(prepared.Profile)); !errors.Is(err, os.ErrNotExist) {
					t.Fatal("failed sign-in left a prepared profile", err)
				}
				if again := a.prepare(request); again.Device == d.Device {
					t.Fatal("retry kept the failed device")
				}
				want(t, "cancel retry", a.approval(a.owner, request, "cancel", nil).StatusCode, 200)
			case "request expires":
				m.mu.Lock()
				m.requests[request].Expires = time.Now()
				m.mu.Unlock()
				f.s.dropMCPRequest(request)
			case "code expires":
				code := a.code(request, proof)
				if _, err := os.Stat(f.s.mcpProfilePath(prepared.Profile)); err != nil || code == "" {
					t.Fatal("the unredeemed code did not keep its profile", err)
				}
				f.s.expireMCPPending(prepared.Profile, time.Now().Add(mcpCodeTTL))
			}
			body := mcpJSON[map[string]string](t, a.approval(a.owner, request, "prepare", nil), 404)
			if body["error"] != "restart_required" {
				t.Fatal(body)
			}
			dirs, err := os.ReadDir(root)
			approvals := store.keyApprovals(f.id("me"))
			if err != nil || len(dirs) != 0 || store.mcpHasProfile(prepared.Profile) || len(gateway.calls) != 0 ||
				len(store.ApprovedBrowsers(f.id("me"))) != 1 || len(approvals) != 0 {
				t.Fatalf("approval left profiles %v, approvals %v, or a device/grant/gateway: %v", dirs, approvals, err)
			}
		})
	}
}

func TestMCPLongDeviceName(t *testing.T) {
	f, _ := testMCPFixture(t)
	a := f.mcpApprover("me")
	name := strings.Repeat("a", 58) + "界🙂" + "tail"
	reg := mcpJSON[map[string]any](t, f.mcpRequest(f.browser(), "POST", mcpRegisterPath, "application/json",
		strings.Replace(mcpRegistrationBody("none"), "Example application", name, 1), nil), 201)
	code, d := a.issue(reg["client_id"].(string))
	if d.Device.Name != strings.Repeat("a", 58)+"界🙂" || code == "" {
		t.Fatalf("signed device name %q", d.Device.Name)
	}
}

func TestMCPRequestLimits(t *testing.T) {
	f, _ := testMCPFixture(t)
	client := f.registerMCPForTest("none")["client_id"].(string)
	query := mcpAuthorizationQuery(client, f.s.mcp.resource)
	open := func(addr string, status int) string {
		t.Helper()
		r := httptest.NewRequest("GET", mcpAuthorizePath+"?"+query.Encode(), nil)
		r.RemoteAddr = addr
		w := httptest.NewRecorder()
		f.s.authorizeMCP(w, r)
		want(t, "authorization capacity", w.Code, status)
		location := w.Header().Get("Location")
		if status == 503 && location != "" {
			t.Fatalf("capacity error redirected: %s", location)
		}
		return mustURL(location).Query().Get("mcp")
	}
	for i := range mcpMaxRequests {
		if i == mcpRequestsPerIP {
			open("first", 503)
		}
		addr := fmt.Sprint(i)
		if i < mcpRequestsPerIP {
			addr = "first"
		}
		key := open(addr, 303)
		t.Cleanup(func() { f.s.dropMCPRequest(key) })
	}
	open("another", 503)
}

func TestMCPGrantAndFamilyLimits(t *testing.T) {
	f, _ := testMCPFixture(t)
	a := f.mcpApprover("me")
	id := f.registerMCPForTest("none")["client_id"].(string)
	store := f.s.store
	first, _ := a.issue(id)
	x := mcpExchange{Client: id, Resource: f.s.mcp.resource, Redirect: testMCPRedirect, Verifier: testMCPVerifier, Token: first}
	token, _, err := store.mcpExchange(x, time.Now())
	if err != nil {
		t.Fatal(err)
	}
	x.Token, _ = a.issue(id)
	for range mcpFamiliesPerGrant - 1 {
		a.issue(id)
	}
	if _, _, err := store.mcpExchange(x, time.Now()); err != errMCPInvalidGrant {
		t.Fatalf("oldest unredeemed code was not retired: %v", err)
	}
	profile := store.mcpAccess(token.Access, x.Resource, time.Now())
	if profile == "" {
		t.Fatal("an active family was evicted")
	}

	// Fill the rest of the account's grants with client metadata identities.
	store.mu.Lock()
	for i := range mcpGrantsPerAccount - 1 {
		key := fmt.Sprint(i)
		store.Browsers[key] = &BrowserRecord{Owner: f.id("me"), Approved: true, Role: proto.RoleAI, Key: &proto.BrowserKey{}}
		store.MCPGrants[key] = &mcpGrant{User: f.id("me"), Browser: key, Epoch: 1, Client: "https://app.example/" + key, Resource: x.Resource}
	}
	store.mu.Unlock()
	a.issue(id)
	another := f.registerMCPForTest("none")["client_id"].(string)
	body := mcpJSON[map[string]string](t, a.approval(a.owner, a.open(another), "prepare", nil), 409)
	if body["error"] != "grant_limit" {
		t.Fatal(body)
	}
	if _, _, err := store.mcpExisting("another account", another, x.Resource); err != nil {
		t.Fatal("another account inherited the grant limit", err)
	}
	for range mcpFamiliesPerGrant - 1 {
		x.Token, _ = a.issue(id)
		if _, _, err := store.mcpExchange(x, time.Now()); err != nil {
			t.Fatal(err)
		}
	}
	request := a.open(id)
	d := a.prepare(request)
	body = mcpJSON[map[string]string](t, a.approval(a.owner, request, "approve", a.proof(d, d.Endorsed+1)), 409)
	if body["error"] != "family_limit" || store.mcpAccess(token.Access, x.Resource, time.Now()) == "" {
		t.Fatal("new approval displaced an active sign-in", body)
	}
}

func TestMCPResourceRateLimitUsesGrant(t *testing.T) {
	f, _ := testMCPFixture(t)
	user := f.id("me")
	resource := f.s.mcp.resource
	var tokens []string
	f.s.store.MCPGrants = make(map[string]*mcpGrant)
	for range 2 {
		profile := randomHex(12)
		token := profile + "." + randomHex(32)
		tokens = append(tokens, token)
		f.s.store.MCPGrants[profile] = &mcpGrant{User: user, Epoch: 1, Resource: resource,
			Families: []mcpFamily{{Access: hashToken(token), AccessUntil: time.Now().Add(time.Minute).Unix()}}}
	}
	send := func(token, addr string, status int) {
		t.Helper()
		w := httptest.NewRecorder()
		r := httptest.NewRequest("POST", mcpResourcePath, strings.NewReader("{}"))
		r.RemoteAddr = addr
		r.Header.Set("Authorization", "Bearer "+token)
		f.s.serveMCP(w, r)
		want(t, "MCP resource limit", w.Code, status)
	}
	for range 240 {
		send(tokens[0], "proxy", 200)
		send("invalid", "proxy", 401)
	}
	send(tokens[0], "proxy", 429)
	send(tokens[0], "elsewhere", 429)
	send(tokens[1], "proxy", 200)
	send("invalid", "proxy", 429)
	send("invalid", "elsewhere", 401)
}
