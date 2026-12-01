package server

import (
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"mime"
	"net/http"
	"net/url"
	"slices"
	"strings"
	"time"

	"deskway/internal/proto"
)

const (
	mcpRequestTTL    = 10 * time.Minute
	mcpMaxRequests   = 256
	mcpRequestsPerIP = 16
)

type mcpAuthorization struct {
	Client, Name, ClientHost, Callback, Redirect, State, Challenge string
	Address, Browser                                               string
	Epoch                                                          uint64
	Loopback, Refresh                                              bool
	Expires                                                        time.Time
	Prepared                                                       mcpPrepared
	timer                                                          *time.Timer
	attempt                                                        uint64
	busy                                                           bool
}

type mcpPrepared struct {
	Profile  string           `json:"-"`
	Existing bool             `json:"-"`
	ID       string           `json:"id"`
	Device   proto.BrowserKey `json:"device"`
	Endorsed int64            `json:"endorsed"`
}

func (s *Server) authorizeMCP(w http.ResponseWriter, r *http.Request) {
	if len(r.URL.RawQuery) > 8192 {
		mcpError(w, http.StatusBadRequest, "invalid_request")
		return
	}
	q, err := url.ParseQuery(r.URL.RawQuery)
	if err != nil {
		mcpError(w, http.StatusBadRequest, "invalid_request")
		return
	}
	m := s.mcp
	if code, description := mcpAuthorizationError(q, m.resource); code != "" {
		mcpError(w, http.StatusBadRequest, code, description)
		return
	}
	if len(q["client_id"]) != 1 || len(q["redirect_uri"]) != 1 {
		mcpError(w, http.StatusBadRequest, "invalid_request")
		return
	}
	clientID, redirect := q.Get("client_id"), q.Get("redirect_uri")
	reg, registered := s.store.mcpClient(clientID, time.Now())
	ok := registered
	client := reg.mcpClient
	var clientHost string
	if !ok {
		if u, valid := mcpMetadataURL(clientID); valid && m.metadata != nil {
			client, ok = m.metadata.get(r.Context(), clientID)
			clientHost = u.Host
		}
	}
	if !ok {
		description := mcpUnknownClient
		if _, document := mcpMetadataURL(clientID); document {
			description = mcpUnusableDocument
		}
		mcpError(w, http.StatusBadRequest, "invalid_client", description)
		return
	}
	callback, ok := client.allowsRedirect(redirect)
	if !ok {
		mcpError(w, http.StatusBadRequest, "invalid_request", "redirect_uri is not registered for this client")
		return
	}
	a := &mcpAuthorization{Client: clientID, Name: client.Name, ClientHost: clientHost,
		Callback: callback.Host, Redirect: redirect, State: q.Get("state"), Challenge: q.Get("code_challenge"),
		Loopback: mcpLoopback(callback),
		Refresh:  slices.Contains(client.Grants, "refresh_token"),
		Address:  clientIP(r), Expires: time.Now().Add(mcpRequestTTL)}
	key := randomHex(32)
	if !s.rememberMCPRequest(key, a) {
		mcpError(w, http.StatusServiceUnavailable, "temporarily_unavailable")
		return
	}
	if registered {
		if err := s.store.mcpUseRegistration(clientID, time.Now()); err != nil {
			s.dropMCPRequest(key)
			mcpError(w, http.StatusServiceUnavailable, "temporarily_unavailable")
			return
		}
	}
	http.Redirect(w, r, "/?mcp="+key, http.StatusSeeOther)
}

func mcpAuthorizationError(q url.Values, resource string) (string, string) {
	if duplicate, description := mcpDuplicate(q); duplicate {
		return "invalid_request", description
	}
	if len(q.Get("state")) > 1024 || strings.ContainsAny(q.Get("state"), "\r\n") {
		return "invalid_request", ""
	}
	challenge, err := base64.RawURLEncoding.Strict().DecodeString(q.Get("code_challenge"))
	if q.Get("code_challenge_method") != "S256" || len(q.Get("code_challenge")) != 43 || len(challenge) != 32 || err != nil {
		return "invalid_request", "code_challenge must be an S256 challenge"
	}
	if q.Get("response_type") == "" {
		return "invalid_request", "response_type must be code"
	}
	if q.Get("response_type") != "code" {
		return "unsupported_response_type", "response_type must be code"
	}
	if q.Get("resource") != resource {
		return "invalid_target", "resource must be " + resource
	}
	if q.Get("scope") != "" {
		return "invalid_scope", "omit the scope parameter"
	}
	return "", ""
}

func mcpDuplicate(values url.Values) (bool, string) {
	for _, name := range []string{"client_id", "client_secret", "code", "code_challenge", "code_challenge_method",
		"code_verifier", "grant_type", "redirect_uri", "refresh_token", "resource", "response_type", "scope", "state"} {
		if len(values[name]) > 1 {
			return true, fmt.Sprintf("parameter %q is sent more than once", name)
		}
	}
	for _, vs := range values {
		if len(vs) != 1 {
			return true, ""
		}
	}
	return false, ""
}

const mcpUnknownClient = "client_id is unknown or expired. Register the client again."

// A metadata document that cannot be fetched or has no callback Deskway accepts.
const mcpUnusableDocument = "Deskway could not fetch or accept the client metadata document named by client_id " +
	"(it needs at least one https, http://127.0.0.1 or http://[::1] redirect_uri). Use dynamic client registration instead."

func mcpPKCE(s string) bool {
	if len(s) < 43 || len(s) > 128 {
		return false
	}
	const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_.~"
	return !strings.ContainsFunc(s, func(c rune) bool { return !strings.ContainsRune(alphabet, c) })
}

func (m *remoteMCP) callback(a *mcpAuthorization, name, value string) string {
	values := url.Values{"iss": {m.issuer}, name: {value}}
	if a.State != "" {
		values.Set("state", a.State)
	}
	separator := "?"
	if strings.Contains(a.Redirect, "?") {
		separator = "&"
	}
	return a.Redirect + separator + values.Encode()
}

func (s *Server) rememberMCPRequest(id string, a *mcpAuthorization) bool {
	m := s.mcp
	m.mu.Lock()
	defer m.mu.Unlock()
	count := 0
	for _, req := range m.requests {
		if req.Address == a.Address {
			count++
		}
	}
	if len(m.requests) >= mcpMaxRequests || count >= mcpRequestsPerIP {
		return false
	}
	m.nextAttempt++
	a.attempt = m.nextAttempt
	m.requests[id] = a
	a.timer = time.AfterFunc(time.Until(a.Expires), func() { s.dropMCPRequest(id) })
	return true
}

func (s *Server) dropMCPRequest(id string) {
	m := s.mcp
	m.mu.Lock()
	a := m.requests[id]
	if a == nil || a.busy {
		m.mu.Unlock()
		return
	}
	delete(m.requests, id)
	a.timer.Stop()
	d := a.Prepared
	m.mu.Unlock()
	if !d.Existing {
		s.discardMCPProfile(d.Profile)
	}
}

func (s *Server) mcpApproval(w http.ResponseWriter, r *http.Request) {
	m := s.mcp
	user, browser := s.sessionOf(r)
	trusted := s.store.mcpCanApprove(user, browser)
	epoch := s.store.accountBinding(user, browser).Epoch
	if r.Method == http.MethodGet {
		q := r.URL.Query()
		m.showApproval(w, q.Get("request"), user, browser, epoch, trusted, q.Get("bind") != "0")
		return
	}
	var body struct {
		Request, Action string
		Grant           struct {
			Approval proto.AIApproval `json:"approval"`
			grantChanges
		}
	}
	deadline := http.NewResponseController(w)
	_ = deadline.SetReadDeadline(time.Now().Add(5 * time.Second))
	err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 16<<10)).Decode(&body)
	_ = deadline.SetReadDeadline(time.Time{})

	m.mu.Lock()
	a := m.requests[body.Request]
	now := time.Now()
	status, code := 0, ""
	switch {
	case !trusted:
		status, code = http.StatusForbidden, "untrusted_browser"
	case r.Header.Get("Origin") != m.issuer:
		status, code = http.StatusForbidden, "invalid_origin"
	case err != nil:
		status, code = http.StatusBadRequest, "invalid_request"
	case a == nil || !now.Before(a.Expires) || a.Browser != browser || a.Epoch != epoch:
		status, code = http.StatusNotFound, "restart_required"
	case a.busy:
		status, code = http.StatusConflict, "busy"
	}
	if code != "" {
		// A busy request is being answered elsewhere: its progress is not this request's to change.
		if err == nil && a != nil && code != "busy" && (a.Browser == "" || a.Browser == browser) {
			m.approvalProgress(user, a, "failed", code, "", now)
		}
		m.mu.Unlock()
		mcpError(w, status, code)
		return
	}
	a.busy = true
	m.mu.Unlock()
	complete, retry := false, false
	defer func() {
		// Keep the request busy until a retry can safely prepare a new profile.
		if retry {
			s.discardMCPPreparation(a.Prepared)
			a.Prepared = mcpPrepared{}
		}
		m.mu.Lock()
		a.busy = false
		remove := complete || !time.Now().Before(a.Expires)
		d := a.Prepared
		if remove {
			a.timer.Stop()
			delete(m.requests, body.Request)
		}
		m.mu.Unlock()
		if remove {
			s.discardMCPPreparation(d)
		}
	}()
	progress := func(stage, code, profile string, now time.Time) {
		m.mu.Lock()
		m.approvalProgress(user, a, stage, code, profile, now)
		m.mu.Unlock()
	}
	fail := func(err error) {
		status, code := mcpApprovalError(err)
		retry = code == "server_error"
		complete = !retry
		progress("failed", code, "", time.Now())
		mcpError(w, status, code)
	}
	switch body.Action {
	case "cancel":
		complete = true
		progress("cancelled", "", "", time.Now())
		writeJSON(w, map[string]string{"redirect": m.callback(a, "error", "access_denied")})
	case "prepare":
		if a.Prepared.Profile == "" {
			d, retired, err := s.store.mcpExisting(user, a.Client, m.resource)
			s.retireMCPProfiles(retired)
			if err == nil && d.Profile == "" {
				name := []rune(a.Name)
				d, err = m.prepare(r.Context(), randomHex(12), s.store.Name(user), string(name[:min(60, len(name))]))
			}
			if err != nil {
				fail(err)
				return
			}
			a.Prepared = d
		}
		progress("waiting_approval", "", "", time.Now())
		writeJSON(w, map[string]any{"device": a.Prepared.Device, "endorsed": a.Prepared.Endorsed})
	case "approve":
		complete = true
		d := a.Prepared
		if d.Profile == "" {
			fail(errMCPEndorse)
			return
		}
		if err := s.store.mcpAuthorizeKeys(user, browser, m.resource, a, d, body.Grant.Approval, body.Grant.grantChanges); err != nil {
			fail(err)
			return
		}
		if !d.Existing {
			if err := m.finish(r.Context(), d.Profile); err != nil {
				fail(err)
				return
			}
		}
		now := time.Now()
		code, pendingUntil, err := s.store.mcpIssueCode(d.Profile, user, browser, a, max(now.Unix(), d.Endorsed+1), now)
		if err != nil {
			fail(err)
			return
		}
		a.Prepared = mcpPrepared{} // The profile now belongs to the grant or its unredeemed codes.
		progress("approved", "", d.Profile, now)
		if !pendingUntil.IsZero() {
			time.AfterFunc(time.Until(pendingUntil), func() { s.expireMCPPending(d.Profile, time.Now()) })
		}
		writeJSON(w, map[string]string{"redirect": m.callback(a, "code", code)})
	default:
		progress("failed", "invalid_request", "", time.Now())
		mcpError(w, http.StatusBadRequest, "invalid_request")
	}
}

func (m *remoteMCP) showApproval(w http.ResponseWriter, request, user, browser string, epoch uint64, trusted, bind bool) {
	m.mu.Lock()
	a := m.requests[request]
	now := time.Now()
	if a == nil || !now.Before(a.Expires) {
		m.mu.Unlock()
		mcpError(w, http.StatusNotFound, "request_expired")
		return
	}
	if a.Browser != "" && (a.Browser != browser || a.Epoch != epoch) {
		m.mu.Unlock()
		mcpError(w, http.StatusNotFound, "other_browser")
		return
	}
	if trusted && bind && a.Browser == "" {
		a.Browser, a.Epoch = browser, epoch
	}
	if !a.busy {
		m.approvalProgress(user, a, "waiting_approval", "", "", now)
	}
	result := map[string]any{"name": a.Name, "callback": a.Callback, "clientHost": a.ClientHost, "loopback": a.Loopback,
		"canApprove": trusted, "signedIn": user != ""}
	m.mu.Unlock()
	writeJSON(w, result)
}

func (s *Server) discardMCPPreparation(d mcpPrepared) {
	if d.Profile != "" && !d.Existing {
		s.store.mcpDiscardPending(d.Profile, time.Now())
		s.discardMCPProfile(d.Profile)
	}
}

func (s *Server) expireMCPPending(profile string, now time.Time) {
	if s.store.mcpDiscardPending(profile, now) {
		s.discardMCPProfile(profile)
	}
}

func mcpApprovalError(err error) (int, string) {
	switch {
	case errors.Is(err, errMCPGrantLimit):
		return http.StatusConflict, "grant_limit"
	case errors.Is(err, errMCPFamilyLimit):
		return http.StatusConflict, "family_limit"
	case errors.Is(err, errMCPEndorse):
		return http.StatusForbidden, "restart_required"
	default:
		return http.StatusServiceUnavailable, "server_error"
	}
}

func (s *Server) tokenMCP(w http.ResponseWriter, r *http.Request) {
	if content, _, _ := mime.ParseMediaType(r.Header.Get("Content-Type")); content != "application/x-www-form-urlencoded" {
		mcpError(w, http.StatusBadRequest, "invalid_request", "Content-Type must be application/x-www-form-urlencoded")
		return
	}
	deadline := http.NewResponseController(w)
	_ = deadline.SetReadDeadline(time.Now().Add(5 * time.Second))
	r.Body = http.MaxBytesReader(w, r.Body, 16<<10)
	err := r.ParseForm()
	_ = deadline.SetReadDeadline(time.Time{})
	duplicate, description := mcpDuplicate(r.PostForm)
	if err != nil || duplicate || r.URL.RawQuery != "" {
		mcpError(w, http.StatusBadRequest, "invalid_request", description)
		return
	}
	q := r.PostForm
	now := time.Now()
	id, method, secret := q.Get("client_id"), "none", q.Get("client_secret")
	authHeaders := r.Header.Values("Authorization")
	if len(authHeaders) != 0 {
		client, encoded, ok := r.BasicAuth()
		if !ok || len(authHeaders) != 1 || q.Has("client_secret") || q.Has("client_id") {
			mcpError(w, http.StatusBadRequest, "invalid_request")
			return
		}
		id, err = url.QueryUnescape(client)
		var secretErr error
		secret, secretErr = url.QueryUnescape(encoded)
		if err != nil || secretErr != nil {
			mcpError(w, http.StatusBadRequest, "invalid_request")
			return
		}
		method = "client_secret_basic"
	} else if q.Has("client_secret") {
		method = "client_secret_post"
	}
	reg, registered := s.store.mcpClient(id, now)
	_, document := mcpMetadataURL(id)
	if registered && (reg.Method != method || method != "none" && !mcpSecretOK(reg.SecretHash, secret)) ||
		!registered && (!document || method != "none") {
		status := http.StatusBadRequest
		if len(authHeaders) != 0 {
			w.Header().Set("WWW-Authenticate", `Basic realm="Deskway OAuth"`)
			status = http.StatusUnauthorized
		}
		if !registered {
			mcpError(w, status, "invalid_client", mcpUnknownClient)
		} else {
			mcpError(w, status, "invalid_client")
		}
		return
	}
	if q.Get("resource") != s.mcp.resource {
		mcpError(w, http.StatusBadRequest, "invalid_target", "resource must be "+s.mcp.resource)
		return
	}
	if q.Get("scope") != "" {
		mcpError(w, http.StatusBadRequest, "invalid_scope", "omit the scope parameter")
		return
	}
	x := mcpExchange{Client: id, Resource: q.Get("resource")}
	switch q.Get("grant_type") {
	case "":
		mcpError(w, http.StatusBadRequest, "invalid_request")
		return
	case "authorization_code":
		x.Token, x.Redirect, x.Verifier = q.Get("code"), q.Get("redirect_uri"), q.Get("code_verifier")
		if x.Token == "" || x.Redirect == "" || !mcpPKCE(x.Verifier) {
			mcpError(w, http.StatusBadRequest, "invalid_request", "an authorization_code exchange requires code, redirect_uri and a valid code_verifier")
			return
		}
	case "refresh_token":
		x.Token, x.Refresh = q.Get("refresh_token"), true
		if x.Token == "" {
			mcpError(w, http.StatusBadRequest, "invalid_request")
			return
		}
	default:
		mcpError(w, http.StatusBadRequest, "unsupported_grant_type")
		return
	}
	result, user, err := s.store.mcpExchange(x, now)
	if errors.Is(err, errMCPInvalidGrant) {
		if !x.Refresh {
			s.mcp.tokenProgress(mcpTokenProfile(x.Token), "", true, now)
		}
		mcpError(w, http.StatusBadRequest, "invalid_grant",
			"the code or refresh token is invalid, expired or already used, or redirect_uri/code_verifier do not match")
	} else if err != nil {
		s.discardMCPProfile(mcpTokenProfile(x.Token))
		mcpError(w, http.StatusInternalServerError, "server_error")
	} else {
		if !x.Refresh {
			s.mcp.tokenProgress(mcpTokenProfile(x.Token), r.UserAgent(), false, now)
		}
		if user != "" {
			s.pushKeyState(user)
		}
		w.Header().Set("Pragma", "no-cache")
		writeJSON(w, result)
	}
}
