# The host's web parts

The host's panel, setup, overlay and Shell window are built from the files here, embedded by
`host/src/ui/mod.rs`, `host/src/ui/terminal.rs` and `host/src/i18n.rs`. They began as a copy of the
controller's (`web/static`) and are now the host's own: they do not follow the controller, and the
host never builds from `web/static` (`tests/unit/host-independence.test.mjs`).

The paths mirror the pages' URLs (`/js/...`, `/vendor/...`, `/fonts/...`), so the files import one
another as they did.

The vendored libraries and fonts are the same versions as the controller's. Their licences are listed
once for the release, from `web/static/vendor/README.md` and `web/static/fonts/`
(`scripts/release-notices.py`). Updating one of them here means updating that list too.
