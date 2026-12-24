//! The pinned scrcpy-server release (Apache-2.0, Genymobile/scrcpy), fetched when first needed.

use artifact::Artifact;

/// The scrcpy version this client speaks. The server refuses any other client version, and the
/// protocol changes between versions, so the server and this client move together.
pub const VERSION: &str = "5.2";
/// The checksum is from the release's SHA256SUMS.txt.
pub const SERVER: Artifact = Artifact {
    name: "scrcpy-server-v5.2",
    url: "https://github.com/Genymobile/scrcpy/releases/download/v5.2/scrcpy-server-v5.2",
    sha256: "24c077cb675b72adfa759e9d46a561585201a999fba172e196de85c71aae7e56",
};

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_server_is_of_the_version_the_client_speaks() {
        assert!(SERVER.name.ends_with(VERSION) && SERVER.url.ends_with(SERVER.name));
    }
}
