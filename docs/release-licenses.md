# Release source and licenses

Official releases publish **Corresponding source** and **License notices** next to the
downloads. SHA256SUMS covers both files. The source archive contains the released commit
with its Rust version stamped, the build and installation scripts, the locked Go and Rust
dependency sources, and the upstream archives for the JavaScript bundles. In-tree Rust patches
remain under `third_party/` with their licenses and are included in the Rust crate notices.
In the source archive,
VENDORED-RUST-NOTICES.txt covers the crates outside the release build, and
THIRD-PARTY-NOTICES.txt covers the release crates. RELEASE-BUILD.txt
records the commit, tag and toolchain versions. The platforms still need their normal SDKs,
system libraries and build tools.

| Distribution | Where to find the notices and version-specific source URL |
| --- | --- |
| Download page | THIRD-PARTY-NOTICES.txt and the corresponding-source link beside the downloads |
| Standalone AI client, including server downloads and in-place updates | `deskway licenses` |
| Windows Host | THIRD-PARTY-NOTICES.txt in its installed program directory |
| macOS Host | `Deskway.app/Contents/Resources/THIRD-PARTY-NOTICES.txt` |
| Linux Host | In the archive, or `deskway-host licenses` |
| Android app | Open the app's license screen for the Android library notices followed by the Host notices and source URL |
| Linux server, including quick installs and upgrades | In the archive, or `deskway-server licenses` |
| Server and local hub in a browser | **Source and licenses** on the sign-in page and in the account menu |
| Server container | `/usr/share/doc/deskway`, the OCI source archive label, or the container command `licenses` |

The common notice covers the Go server, the Rust Host and CLI, their toolchain library notices,
and the vendored browser assets. It includes the Microsoft WebView2 Loader notices from the
matching SDK. The Windows installer uses the system's WebView2 Runtime. Linux Host and CLI
use the distribution's OpenSSL, and macOS Host uses the platform frameworks.
The [AGPLv3 section 7 additional permission](../README.md#webview2-loader-additional-permission)
allows distribution with the official WebView2 Loader without supplying the Loader's source code.

The container retains the pinned Distroless base's copyright files in `/usr/share/doc`.
The Debian source packages are pinned in [scripts/distroless-source.json](../scripts/distroless-source.json)
and listed in `third_party/debian/SOURCE-INDEX.txt` in the release source archive. Each `.dsc` descriptor
is bundled with all the files it lists.
The [Distroless build source](https://github.com/GoogleContainerTools/distroless) describes the
assembly. When updating the base digest in the Dockerfile, check both architectures and update
the exact packages and checksums in scripts/distroless-source.json.

For a downstream distribution, generate notices for the actual dependencies and replace the
development copy at web/static/legal/THIRD-PARTY-NOTICES.txt with the version-specific notice
and source URL before building. Distribute the notices alongside the downloads. If your
modified Deyrion runs over a network, offer its corresponding source to remote users via the
visible **Source and licenses** links. See [AGPL sections 6 and 13](https://www.gnu.org/licenses/agpl-3.0.html).
