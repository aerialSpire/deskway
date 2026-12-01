package server

import (
	"errors"
	"net/http"
	"strings"
	"time"
)

func writeLoginCookie(w http.ResponseWriter, r *http.Request, id, secret string) {
	http.SetCookie(w, &http.Cookie{
		Name: sessionCookie, Value: id + "." + secret,
		Path: "/", MaxAge: int(sessionTTL.Seconds()), HttpOnly: true,
		Secure: isHTTPS(r), SameSite: http.SameSiteStrictMode,
	})
}

func (s *Server) displacedLogin(r *http.Request) loginBinding {
	account, login := s.sessionOf(r)
	if account == "" || s.store.BrowserRole(login) != "" {
		return loginBinding{}
	}
	return loginBinding{Account: account, Login: login}
}

func (s *Server) endDisplacedLogin(binding loginBinding) {
	if binding.Login != "" {
		s.endControllerLogin(binding.Account, binding.Login)
	}
}

func (s *Server) handlePasswordLogin(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	var body loginCredential
	if !sameOriginJSON(w, r) || !decodeBody(w, r, 4096, &body) {
		return
	}
	body.User = strings.TrimSpace(body.User)
	displaced := s.displacedLogin(r)
	var binding loginBinding
	var secret string
	var err error
	if !s.attempt(w, r, http.StatusUnauthorized, errLoginProof.Error(), func() bool {
		binding, secret, err = s.store.createLogin(body, browserLabel(r.UserAgent()), clientIP(r), time.Now(), displaced)
		return !errors.Is(err, errLoginProof)
	}) {
		return
	}
	if err != nil {
		storeError(w, err)
		return
	}
	s.endDisplacedLogin(displaced)
	writeLoginCookie(w, r, binding.Login, secret)
	s.pushKeyState(binding.Account)
	writeJSON(w, binding)
}

func (s *Server) handleScopedLogout(w http.ResponseWriter, r *http.Request) {
	if !sameOriginJSON(w, r) {
		return
	}
	var body struct {
		Login string `json:"login_id"`
		Token string `json:"logout_token"`
	}
	if !decodeBody(w, r, 1024, &body) {
		return
	}
	var account string
	var err error
	if canonicalHex(body.Login, 16) {
		if canonicalHex(body.Token, 32) {
			account, err = s.store.logout(body.Login, body.Token)
		} else if body.Token == "" {
			// Recover from lost browser keys using only the exact login in the cookie.
			owner, login := s.sessionOf(r)
			if login == body.Login {
				var removed bool
				removed, err = s.store.revokeLogin(owner, login)
				if removed {
					account = owner
				}
			}
		}
	}
	if err != nil {
		storeError(w, err)
		return
	}
	if account != "" {
		s.endControllerLogin(account, body.Login)
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) handleRekeyPlan(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, s.store.rekeyPlan(userOf(r)))
}

func (s *Server) handleKeySetupDetails(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	details, err := s.store.keySetupDetails(r.URL.Query().Get("c"))
	if errors.Is(err, errAccountLink) {
		http.Error(w, err.Error(), http.StatusGone)
		return
	}
	if err != nil {
		storeError(w, err)
		return
	}
	writeJSON(w, struct {
		keySetupDetails
		LocalOrigin string `json:"local_origin,omitempty"`
	}{details, s.localPasswordOrigin(r)})
}

func (s *Server) handleKeySetup(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	var request keySetupRequest
	if !sameOriginJSON(w, r) || !decodeBody(w, r, 4096, &request) {
		return
	}
	request.Name, request.Display = strings.TrimSpace(request.Name), strings.TrimSpace(request.Display)
	displaced := s.displacedLogin(r)
	var binding loginBinding
	var secret string
	var ended loginRevocation
	var err error
	if !s.attempt(w, r, http.StatusGone, errAccountLink.Error(), func() bool {
		binding, secret, ended, err = s.store.redeemKeyLink(request, browserLabel(r.UserAgent()), clientIP(r), time.Now(), displaced)
		return !errors.Is(err, errAccountLink)
	}) {
		return
	}
	if err != nil {
		storeError(w, err)
		return
	}
	if ended.logins != nil {
		s.passwordChanged(binding.Account, ended)
	}
	if !ended.logins[displaced.Login] {
		s.endDisplacedLogin(displaced)
	}
	writeLoginCookie(w, r, binding.Login, secret)
	writeJSON(w, binding)
}

func (s *Server) handleKeyPasswordChange(w http.ResponseWriter, r *http.Request) {
	var request passwordChange
	if !sameOriginJSON(w, r) || !decodeBody(w, r, 64<<10, &request) {
		return
	}
	account := userOf(r)
	var ended loginRevocation
	var err error
	if !s.attempt(w, r, http.StatusForbidden, errLoginProof.Error(), func() bool {
		ended, err = s.store.changePassword(account, browserOf(r), request)
		return !errors.Is(err, errLoginProof)
	}) {
		return
	}
	if err != nil {
		storeError(w, err)
		return
	}
	s.passwordChanged(account, ended)
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) handleHostEnrollment(w http.ResponseWriter, r *http.Request) {
	var body hostEnrollment
	if !decodeBody(w, r, 4096, &body) {
		return
	}
	body.User, body.Name = strings.TrimSpace(body.User), strings.TrimSpace(body.Name)
	if body.Name == "" || len(body.Name) > 128 || len(body.OS) > 16 {
		http.Error(w, "bad device", http.StatusBadRequest)
		return
	}
	var binding loginBinding
	var replaced string
	var err error
	check := r.URL.Query().Get("check") == "1"
	if !check && body.Epoch == 0 {
		storeError(w, errKeyUpdate)
		return
	}
	if !s.attempt(w, r, http.StatusUnauthorized, errLoginProof.Error(), func() bool {
		binding, replaced, err = s.store.enrollHost(body, bearer(r), time.Now(), check)
		return !errors.Is(err, errLoginProof)
	}) {
		return
	}
	if err != nil {
		storeError(w, err)
		return
	}
	if !check {
		if replaced != "" {
			s.dropComputer(replaced)
		}
		s.broadcastDevices()
	}
	writeJSON(w, binding)
}

func (s *Server) handleHostSync(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	id, token := r.URL.Query().Get("id"), bearer(r)
	if !canonicalHex(id, 16) || !canonicalHex(token, 32) {
		http.Error(w, "unauthorized", http.StatusUnauthorized)
		return
	}
	status, ok := s.store.syncHost(id, token)
	if !ok {
		http.Error(w, "unauthorized", http.StatusUnauthorized)
		return
	}
	writeJSON(w, status)
}

func (s *Server) handleHostAck(w http.ResponseWriter, r *http.Request) {
	var body struct {
		ID    string `json:"id"`
		Epoch uint64 `json:"epoch"`
	}
	if !decodeBody(w, r, 1024, &body) {
		return
	}
	if err := s.store.acknowledgeHost(r.URL.Query().Get("id"), bearer(r), body.ID, body.Epoch); err != nil {
		storeError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func bearer(r *http.Request) string {
	value, _ := strings.CutPrefix(r.Header.Get("Authorization"), "Bearer ")
	return value
}
