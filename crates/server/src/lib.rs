//! The Host and CLI's connection to the Deskway server named in their sign-in.

use std::io::Read;
use std::net::TcpStream;
use std::sync::Arc;
use std::time::Duration;

use anyhow::{bail, ensure, Context, Result};
use native_tls::{Certificate, TlsConnector};
use tungstenite::{
    client::{uri_mode, IntoClientRequest},
    handshake::{client::Request, HandshakeError},
    stream::{MaybeTlsStream, Mode},
    Connector, WebSocket,
};
use wire::crypto::{hex, sha256};

pub struct Address {
    base: String,
    pin: Option<String>,
}

impl Address {
    pub fn parse(address: &str) -> Result<Self> {
        let (base, pin) = match address.trim().split_once('#') {
            Some((base, fragment)) => {
                let pin = fragment
                    .strip_prefix("ca=")
                    .filter(|p| p.len() == 64 && p.bytes().all(|b| b.is_ascii_hexdigit()))
                    .context("expected #ca= followed by 64 hex digits")?;
                (base, Some(pin.to_ascii_lowercase()))
            }
            None => (address.trim(), None),
        };
        let base = base.trim_end_matches('/');
        let mut base = if base.starts_with("http://") || base.starts_with("https://") {
            base.to_string()
        } else {
            format!("https://{base}")
        };
        if pin.is_some() {
            let url = url::Url::parse(&base).context("invalid local server address")?;
            ensure!(
                url.scheme() == "https"
                    && url.host().is_some()
                    && url.path() == "/"
                    && url.query().is_none()
                    && url.username().is_empty()
                    && url.password().is_none(),
                "a pinned server address must be an HTTPS origin"
            );
            base = url.origin().ascii_serialization();
        }
        Ok(Self { base, pin })
    }

    pub fn base(&self) -> &str {
        &self.base
    }

    pub fn saved(&self) -> String {
        self.pin.as_ref().map_or_else(
            || self.base.clone(),
            |pin| format!("{}#ca={pin}", self.base),
        )
    }

    pub fn is_pinned(&self) -> bool {
        self.pin.is_some()
    }

    pub fn fingerprint(&self) -> Option<&str> {
        self.pin.as_deref()
    }

    pub fn trust_identity(&self) -> Result<String> {
        if let Some(pin) = &self.pin {
            return Ok(format!("local:{pin}"));
        }
        self.password_origin(None)
    }

    /// For a pinned hub reached by localhost or IP, `local_origin` comes from verified TLS.
    pub fn password_origin(&self, local_origin: Option<&str>) -> Result<String> {
        let url = url::Url::parse(&self.base).context("invalid server address")?;
        ensure!(url.host().is_some() && url.path() == "/" && url.query().is_none() &&
            url.username().is_empty() && url.password().is_none(), "the server address must be an origin");
        ensure!(url.scheme() == "https" || url.scheme() == "http" &&
            matches!(url.host_str(), Some("localhost" | "127.0.0.1" | "[::1]")),
            "the server address must use HTTPS");
        if self.is_pinned() && matches!(url.host(), Some(url::Host::Domain("localhost") | url::Host::Ipv4(_) | url::Host::Ipv6(_))) {
            let origin = local_origin.context("the local hub did not report its canonical origin")?;
            let alias = url::Url::parse(origin).context("invalid local hub origin")?;
            ensure!(alias.origin().ascii_serialization() == origin && alias.scheme() == "https" &&
                alias.port() == url.port() && alias.host_str().and_then(|host| host.strip_suffix(".local"))
                    .is_some_and(|label| !label.is_empty() && !label.contains('.')),
                "invalid local hub origin");
            return Ok(origin.to_owned());
        }
        Ok(url.origin().ascii_serialization())
    }

    /// The only unverified request. It carries no credentials and does not follow redirects.
    /// The root endpoint serves DER even though the saved certificate is PEM.
    pub fn fetch_root(&self) -> Result<Option<String>> {
        if !self.is_pinned() {
            return Ok(None);
        }
        let tls = TlsConnector::builder()
            .danger_accept_invalid_certs(true)
            .danger_accept_invalid_hostnames(true)
            .build()?;
        let http = ureq::builder()
            .redirects(0)
            .timeout(Duration::from_secs(30))
            .tls_connector(Arc::new(tls))
            .build();
        let response = http
            .get(&format!("{}/local/ca.crt", self.base))
            .call()
            .context("fetch the local server root")?;
        ensure!(
            response.status() == 200,
            "the local server root request returned {}",
            response.status()
        );
        let mut der = Vec::new();
        const MAX_ROOT: u64 = 64 * 1024;
        response
            .into_reader()
            .take(MAX_ROOT + 1)
            .read_to_end(&mut der)?;
        ensure!(
            der.len() as u64 <= MAX_ROOT,
            "the local server root is too large"
        );
        Ok(Some(self.pin_root(&der)?))
    }

    pub fn pin_root(&self, der: &[u8]) -> Result<String> {
        self.check_pin(der)?;
        Certificate::from_der(der).context("invalid local server root")?;
        Ok(pem_rfc7468::encode_string(
            "CERTIFICATE",
            pem_rfc7468::LineEnding::LF,
            der,
        )?)
    }

    fn check_pin(&self, der: &[u8]) -> Result<()> {
        ensure!(
            self.pin.as_deref() == Some(hex(&sha256(der)).as_str()),
            "local server root fingerprint does not match the address"
        );
        Ok(())
    }

    pub fn connection(&self, root: Option<&str>) -> Result<Connection> {
        let tls = if self.is_pinned() {
            let der =
                self.verified_root(root.context("the pinned local server root is missing")?)?;
            Some(
                TlsConnector::builder()
                    .disable_built_in_roots(true)
                    .add_root_certificate(Certificate::from_der(&der)?)
                    .build()?,
            )
        } else {
            None
        };
        Ok(Connection {
            base: self.base.clone(),
            tls,
        })
    }

    pub fn verified_root(&self, pem: &str) -> Result<Vec<u8>> {
        let der = root_der(pem)?;
        self.check_pin(&der)?;
        Ok(der)
    }
}

pub fn root_der(pem: &str) -> Result<Vec<u8>> {
    let (label, der) = pem_rfc7468::decode_vec(pem.as_bytes())?;
    ensure!(label == "CERTIFICATE", "expected a PEM certificate");
    Ok(der)
}

#[cfg(test)]
mod test_tls;

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_tls::{listen, TestTls};

    #[test]
    fn password_origin_uses_the_lan_name_for_pinned_localhost_and_ip_aliases() {
        let pin = "ab".repeat(32);
        let canonical = "https://hub.local:18499";
        let lan = Address::parse(&format!("{canonical}#ca={pin}")).unwrap();
        assert_eq!(lan.password_origin(Some("https://other.local:18499")).unwrap(), canonical);
        for host in ["localhost", "192.168.0.1", "[fd00::1]"] {
            let base = format!("https://{host}:18499");
            let pinned = Address::parse(&format!("{base}#ca={pin}")).unwrap();
            assert_eq!(pinned.password_origin(Some(canonical)).unwrap(), canonical);
            assert!(pinned.password_origin(Some("https://hub.local:8443")).is_err());
            assert!(pinned.password_origin(Some("https://other.hub.local:18499")).is_err());
            assert!(pinned.password_origin(None).is_err());
            assert_eq!(pinned.trust_identity().unwrap(), lan.trust_identity().unwrap());
            let unpinned = Address::parse(&base).unwrap();
            assert_eq!(unpinned.password_origin(Some(canonical)).unwrap(), base);
        }
    }

    #[test]
    fn parses_server_addresses() {
        let pin = "ab".repeat(32);
        for (input, base, saved) in [
            (
                " desk.example.com/ ".to_string(),
                "https://desk.example.com",
                "https://desk.example.com".to_string(),
            ),
            (
                "http://127.0.0.1:8080/".to_string(),
                "http://127.0.0.1:8080",
                "http://127.0.0.1:8080".to_string(),
            ),
            (
                format!(" https://HUB.local:18599/#ca={} ", pin.to_uppercase()),
                "https://hub.local:18599",
                format!("https://hub.local:18599#ca={pin}"),
            ),
            (
                format!("[::1]:18599#ca={pin}"),
                "https://[::1]:18599",
                format!("https://[::1]:18599#ca={pin}"),
            ),
        ] {
            let address = Address::parse(&input).unwrap();
            assert_eq!(address.base(), base);
            assert_eq!(address.saved(), saved);
        }
        for invalid in [
            "https://hub.local#ca=abc".to_string(),
            "https://hub.local#setup=x".to_string(),
            format!("https://hub.local#ca={}", "g".repeat(64)),
            format!("http://hub.local#ca={pin}"),
            format!("https://hub.local/subpath#ca={pin}"),
            format!("https://hub.local/?query#ca={pin}"),
            format!("https://user@hub.local#ca={pin}"),
        ] {
            assert!(Address::parse(&invalid).is_err(), "{invalid}");
        }
    }

    #[test]
    fn refuses_a_different_root_on_first_contact() {
        let listener = listen();
        let trusted = TestTls::new();
        let other = TestTls::new();
        let address = Address::parse(&trusted.address(&listener)).unwrap();
        let serve = std::thread::spawn(move || {
            other.reply(&listener, "GET /local/ca.crt", "200 OK", &[], &other.root);
        });
        let error = address.fetch_root().unwrap_err();
        assert!(
            error.to_string().contains("fingerprint does not match"),
            "{error:#}"
        );
        serve.join().unwrap();
    }

    #[test]
    fn trusts_the_pinned_chain_and_rejects_another_chain() {
        let listener = listen();
        let trusted = TestTls::new();
        let address = Address::parse(&trusted.address(&listener)).unwrap();
        let serve = std::thread::spawn(move || {
            trusted.reply(&listener, "GET /local/ca.crt", "200 OK", &[], &trusted.root);
            trusted.reply(&listener, "GET /check", "200 OK", &[], b"trusted");
            trusted.reply(&listener, "GET /ws/client", "401 Unauthorized", &[], b"");
            let other = TestTls::new();
            if let Ok(mut tls) = other.handshake(&listener) {
                // Schannel can report a trust failure after the TLS handshake completes.
                // The client must never send an HTTP request over that connection.
                assert!(!matches!(tls.read(&mut [0]), Ok(1)));
            }
        });
        let root = address.fetch_root().unwrap().unwrap();
        let connection = address.connection(Some(&root)).unwrap();
        let http = connection
            .http(ureq::builder().timeout(Duration::from_secs(5)))
            .unwrap();
        let url = connection.url("/check");
        assert_eq!(
            http.get(&url).call().unwrap().into_string().unwrap(),
            "trusted"
        );
        let error = connection.websocket("/ws/client", |_| Ok(())).unwrap_err();
        assert!(
            matches!(error.downcast_ref::<tungstenite::Error>(), Some(tungstenite::Error::Http(r)) if r.status() == 401)
        );
        assert!(matches!(
            http.get(&url).call(),
            Err(ureq::Error::Transport(_))
        ));
        serve.join().unwrap();
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn pinned_connection_refuses_a_system_trusted_ca() {
        const ADDRESS: &str = "DESKWAY_TEST_PINNED_ADDRESS";
        const ROOT: &str = "DESKWAY_TEST_PINNED_ROOT";

        if let Ok(saved) = std::env::var(ADDRESS) {
            let pinned = Address::parse(&saved).unwrap();
            let public = Address::parse(pinned.base())
                .unwrap()
                .connection(None)
                .unwrap();
            let check = |c: Connection| {
                c.http(ureq::builder().timeout(Duration::from_secs(5)))
                    .unwrap()
                    .get(&c.url("/check"))
                    .call()
            };
            assert_eq!(
                check(public).unwrap().into_string().unwrap(),
                "system trusted"
            );
            let connection = pinned
                .connection(Some(&std::env::var(ROOT).unwrap()))
                .unwrap();
            assert!(matches!(check(connection), Err(ureq::Error::Transport(_))));
            return;
        }

        let listener = listen();
        let pinned = TestTls::new();
        let system = TestTls::new();
        let saved = pinned.address(&listener);
        let root = Address::parse(&saved)
            .unwrap()
            .pin_root(&pinned.root)
            .unwrap();
        let system_root = Address::parse(&system.address(&listener))
            .unwrap()
            .pin_root(&system.root)
            .unwrap();
        let bundle = std::env::temp_dir().join(format!(
            "deskway-test-root-{}.pem",
            hex(&wire::crypto::random::<16>()),
        ));
        std::fs::write(&bundle, system_root).unwrap();

        let serve = std::thread::spawn(move || {
            system.reply(&listener, "GET /check", "200 OK", &[], b"system trusted");
            if let Ok(mut tls) = system.handshake(&listener) {
                assert!(!matches!(tls.read(&mut [0]), Ok(1)));
            }
        });
        // OpenSSL probes its default roots once per process.
        let result = std::process::Command::new(std::env::current_exe().unwrap())
            .args([
                "--exact",
                "tests::pinned_connection_refuses_a_system_trusted_ca",
            ])
            .env("SSL_CERT_FILE", &bundle)
            .env(ADDRESS, saved)
            .env(ROOT, root)
            .output()
            .unwrap();
        std::fs::remove_file(bundle).unwrap();
        assert!(
            result.status.success(),
            "{}",
            String::from_utf8_lossy(&result.stdout)
        );
        serve.join().unwrap();
    }
}

pub struct Connection {
    base: String,
    tls: Option<TlsConnector>,
}

impl Connection {
    pub fn url(&self, path: &str) -> String {
        format!("{}{path}", self.base)
    }

    pub fn http(&self, builder: ureq::AgentBuilder) -> Result<ureq::Agent> {
        let (builder, tls) = match &self.tls {
            Some(tls) => (builder.redirects(0), tls.clone()),
            None => (builder, TlsConnector::new()?),
        };
        Ok(builder.tls_connector(Arc::new(tls)).build())
    }

    pub fn websocket(
        &self,
        path: &str,
        headers: impl FnOnce(&mut Request) -> Result<()>,
    ) -> Result<WebSocket<MaybeTlsStream<TcpStream>>> {
        self.websocket_with_tcp(path, headers, |host, port| {
            Ok(TcpStream::connect((host, port))?)
        })
    }

    pub fn websocket_with_tcp(
        &self,
        path: &str,
        headers: impl FnOnce(&mut Request) -> Result<()>,
        mut connect: impl FnMut(&str, u16) -> Result<TcpStream>,
    ) -> Result<WebSocket<MaybeTlsStream<TcpStream>>> {
        let mut request =
            format!("{}{path}", self.base.replacen("http", "ws", 1)).into_client_request()?;
        headers(&mut request)?;
        let max_redirects = if self.tls.is_some() { 0 } else { 3 };
        for attempt in 0..=max_redirects {
            let uri = request.uri();
            let host = uri.host().context("missing WebSocket hostname")?;
            let default_port = if matches!(uri_mode(uri)?, Mode::Tls) {
                443
            } else {
                80
            };
            let socket = connect(
                host.trim_matches(['[', ']']),
                uri.port_u16().unwrap_or(default_port),
            )?;
            socket.set_nodelay(true)?;
            let tls = self.tls.clone().map(Connector::NativeTls);
            match tungstenite::client_tls_with_config(request.clone(), socket, None, tls) {
                Ok((ws, _)) => return Ok(ws),
                Err(HandshakeError::Failure(tungstenite::Error::Http(response)))
                    if response.status().is_redirection() && attempt < max_redirects =>
                {
                    let Some(location) = response.headers().get("Location") else {
                        return Err(tungstenite::Error::Http(response).into());
                    };
                    *request.uri_mut() = location.to_str()?.parse()?;
                }
                Err(HandshakeError::Failure(e)) => return Err(e.into()),
                Err(HandshakeError::Interrupted(_)) => {
                    bail!("the blocking WebSocket handshake was interrupted");
                }
            }
        }
        unreachable!("the last WebSocket attempt cannot redirect")
    }
}
