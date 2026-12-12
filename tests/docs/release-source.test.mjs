import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';

test('release notices include a patched crate from the staged source tree', () => {
  const python = process.platform === 'win32' ? 'python' : 'python3';
  const check = spawnSync(python, ['-B', '-c', `
import json
from pathlib import Path
import runpy
import tempfile
import tomllib

module = runpy.run_path("scripts/release-notices.py")
root = module["ROOT"]
patch = next((root / "third_party").glob("sctp-proto-*/Cargo.toml"))
package = dict(tomllib.loads(patch.read_text(encoding="utf-8"))["package"],
               id="patch", manifest_path=str(patch), source=None)
dummy = dict(name="deskway-host", version="0.2.0", id="host",
             source=None, manifest_path=str(root / "host" / "Cargo.toml"))
metadata = dict(
    workspace_members=["host"],
    packages=[dummy, package],
    resolve=dict(nodes=[
        dict(id="host", deps=[dict(pkg="patch", dep_kinds=[dict(kind=None)])]),
        dict(id="patch", deps=[]),
    ]),
)
module["workspace_release_crates"].__globals__["command"] = lambda *args: json.dumps(metadata)
assert module["workspace_release_crates"]() == [package]

with tempfile.TemporaryDirectory() as directory:
    archive = Path(directory)
    (archive / "vendor-rust").mkdir()
    import shutil
    staged = archive / "third_party" / patch.parent.name
    staged.mkdir(parents=True)
    for name in ("Cargo.toml", "LICENSE-MIT", "LICENSE-APACHE"):
        shutil.copyfile(patch.parent / name, staged / name)
    notices = module["Notices"]()
    module["rust_package_notices"](notices, package, patch.parent, None, {})
    full = archive / "THIRD-PARTY-NOTICES.txt"
    notices.write(full, [])
    text = full.read_text(encoding="utf-8")
    assert package["name"] in text and "LICENSE-MIT" in text and "LICENSE-APACHE" in text
    module["vendored_rust_notices"](archive, {(package["name"], package["version"])}, None, {})
    assert "0 of the 1" in (archive / "VENDORED-RUST-NOTICES.txt").read_text(encoding="utf-8")
`], { encoding: 'utf8' });
  assert.ifError(check.error);
  assert.equal(check.status, 0, check.stderr);
});
