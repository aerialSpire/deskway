use sctp_proto::{ClientConfig, Endpoint, EndpointConfig, TransportConfig};
use std::sync::Arc;
use std::time::Duration;

#[test]
fn retransmission_backoff_stays_at_three_seconds() {
    let mut endpoint = Endpoint::new(Arc::new(EndpointConfig::default()), None);
    let mut config = ClientConfig::default();
    config.transport = Arc::new(TransportConfig::default().with_max_init_retransmits(None));
    // Drop each outgoing INIT so the association keeps retransmitting.
    let (_, mut association) = endpoint.connect(config, "127.0.0.1:5000".parse().unwrap()).unwrap();
    let mut due = association.poll_timeout().unwrap();
    for _ in 0..60 {
        association.handle_timeout(due);
        assert!(association.poll_transmit(due).is_some());
        let next = association.poll_timeout().unwrap();
        assert_eq!(next - due, Duration::from_secs(3));
        due = next;
    }
}
