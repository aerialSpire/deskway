#!/usr/bin/env python3
"""Collect release notices and stage browser and Debian sources for the source archive."""

import argparse
import base64
from collections import defaultdict
from dataclasses import dataclass
import gzip
import hashlib
from html.parser import HTMLParser
import io
import json
import os
from pathlib import Path
import re
import subprocess
import tarfile
import time
import tomllib
from urllib.error import HTTPError, URLError
from urllib.request import urlopen
import zipfile


ROOT = Path(__file__).resolve().parents[1]
TARGETS = (
    ("windows", "amd64", "x86_64-pc-windows-msvc"),
    ("darwin", "amd64", "x86_64-apple-darwin"),
    ("darwin", "arm64", "aarch64-apple-darwin"),
    ("linux", "amd64", "x86_64-unknown-linux-gnu"),
    ("linux", "arm64", "aarch64-unknown-linux-gnu"),
    ("android", "arm64", "aarch64-linux-android"),
    ("android", "amd64", "x86_64-linux-android"),
)
LEGAL_NAME = re.compile(
    r"^(?:licen[cs]es?|copying|copyright|notice|patents|unlicense|legal|authors|contributors)(?:[ ._-].*)?$",
    re.IGNORECASE,
)
# Copyright and attribution files are included, but do not stand in for license terms.
LICENSE_TERM_NAME = re.compile(r"^(?:licen[cs]e|copying|unlicense)", re.IGNORECASE)
LEGAL_SUFFIXES = {"", ".0", ".1", ".md", ".rst", ".txt", ".html"}
# Each choice that is used has a public license in the release notice. Compound
# licenses retain their upstream terms, including MPL file-level source obligations.
REVIEWED_RUST = {
    "0BSD", "Apache-2.0", "Apache-2.0 WITH LLVM-exception", "BSD-2-Clause",
    "BSD-3-Clause", "CC0-1.0", "IJG", "ISC", "MIT", "MIT-0", "MPL-2.0",
    "Unicode-3.0", "Unlicense", "Zlib", "bzip2-1.0.6",
}


@dataclass(frozen=True)
class RustLicenseOverride:
    file: str | None = None
    repository: str | None = None
    revision: str | None = None
    standard_text: str | None = None
    choice: str | None = None
    declared: str | None = None
    versions: tuple[str, ...] = ()
    required_text: str | None = None


# An upstream file uses the crate's recorded Git revision unless explicitly pinned.
# A file without a repository is shipped in the crate. A choice without a file uses
# the standard license text alongside the crate's published attribution.
RUST_LICENSE_OVERRIDES = {
    **dict.fromkeys(
        ("block2", "dispatch2", "objc2", "objc2-app-kit", "objc2-av-foundation", "objc2-avf-audio", "objc2-cloud-kit",
         "objc2-core-audio", "objc2-core-audio-types", "objc2-core-data", "objc2-core-foundation",
         "objc2-core-graphics", "objc2-core-image", "objc2-core-media", "objc2-core-media-io", "objc2-core-text",
         "objc2-core-video", "objc2-encode", "objc2-exception-helper", "objc2-foundation",
         "objc2-image-io", "objc2-io-kit", "objc2-io-surface", "objc2-media-toolbox", "objc2-metal", "objc2-quartz-core",
         "objc2-screen-capture-kit", "objc2-security", "objc2-service-management",
         "objc2-ui-kit", "objc2-uniform-type-identifiers", "objc2-video-toolbox", "objc2-web-kit"),
        RustLicenseOverride("LICENSE.md", "madsmtm/objc2", standard_text="MIT"),
    ),
    **dict.fromkeys(
        ("is", "str0m-apple-crypto", "str0m-openssl", "str0m-proto", "str0m-wincrypto"),
        RustLicenseOverride("LICENSE-MIT.txt", "algesten/str0m"),
    ),
    **dict.fromkeys(
        ("webview2-com", "webview2-com-macros", "webview2-com-sys"),
        RustLicenseOverride("LICENSE", "wravery/webview2-rs"),
    ),
    **dict.fromkeys(
        ("dlopen2", "dlopen2_derive"), RustLicenseOverride("LICENSE", "OpenByteDev/dlopen2"),
    ),
    **dict.fromkeys(
        ("ndk", "ndk-sys"), RustLicenseOverride("LICENSE-MIT", "rust-mobile/ndk"),
    ),
    **dict.fromkeys(
        ("phf", "phf_codegen", "phf_generator", "phf_macros", "phf_shared"),
        RustLicenseOverride("LICENSE", "sfackler/rust-phf"),
    ),
    "asn1-rs-impl": RustLicenseOverride("LICENSE-MIT", "rusticata/asn1-rs"),
    "jni-sys-macros": RustLicenseOverride("LICENSE-MIT", "jni-rs/jni-sys"),
    "match_token": RustLicenseOverride("LICENSE-MIT", "servo/html5ever"),
    "ndk-context": RustLicenseOverride("LICENSE-MIT", "rust-windowing/android-ndk-rs"),
    "selectors": RustLicenseOverride("LICENSE", "servo/servo"),
    "libappindicator-sys": RustLicenseOverride("LICENSE-MIT", "tauri-apps/libappindicator-rs", versions=("0.9.0",)),
    "winapi-i686-pc-windows-gnu": RustLicenseOverride(
        "i686/LICENSE-MIT", "retep998/winapi-rs", revision="796a8e6c2971dc2ff1bcff166e6671284f9b5b6b", versions=("0.4.0",),
    ),
    "winapi-x86_64-pc-windows-gnu": RustLicenseOverride(
        "x86_64/LICENSE-MIT", "retep998/winapi-rs", revision="796a8e6c2971dc2ff1bcff166e6671284f9b5b6b", versions=("0.4.0",),
    ),
    "cesu8": RustLicenseOverride(choice="Apache-2.0", declared="Apache-2.0/MIT", versions=("1.1.0",)),
    "convert_case": RustLicenseOverride(choice="MIT", declared="MIT", versions=("0.4.0",)),
    "fxhash": RustLicenseOverride(choice="Apache-2.0", declared="Apache-2.0/MIT", versions=("0.2.1",)),
    # The upstream repository has no license file either.
    "openh264": RustLicenseOverride(choice="BSD-2-Clause", declared="BSD-2-Clause", versions=("0.9.10",)),
    "mac": RustLicenseOverride(choice="Apache-2.0", declared="MIT/Apache-2.0", versions=("0.1.1",)),
    "r-efi": RustLicenseOverride(
        "AUTHORS", choice="MIT", declared="MIT OR Apache-2.0 OR LGPL-2.1-or-later",
        versions=("5.3.0", "6.0.0"), required_text="Permission is hereby granted",
    ),
}
BROWSER_ARCHIVES = (
    ("https://registry.npmjs.org/@xterm/xterm/-/xterm-6.0.0.tgz",
     "TQwDdQGtwwDt+2cgKDLn0IRaSxYu1tSUjgKarSDkUM0ZNiSRXFpjxEsvc/Zgc5kq5omJ+V0a8/kIM2WD3sMOYg==",
     {"lib/xterm.mjs": "xterm.mjs", "css/xterm.css": "xterm.css", "LICENSE": "xterm.LICENSE"}),
    ("https://registry.npmjs.org/@xterm/addon-fit/-/addon-fit-0.11.0.tgz",
     "jYcgT6xtVYhnhgxh3QgYDnnNMYTcf8ElbxxFzX0IZo+vabQqSPAjC3c1wJrKB5E19VwQei89QCiZZP86DCPF7g==",
     {"lib/addon-fit.mjs": "addon-fit.mjs", "LICENSE": "addon-fit.LICENSE"}),
    ("https://registry.npmjs.org/@xterm/addon-search/-/addon-search-0.16.0.tgz",
     "9OeuBFu0/uZJPu+9AHKY6g/w0Czyb/Ut0A5t79I4ULoU4IfU5BEpPFVGQxP4zTTMdfZEYkVIRYbHBX1xWwjeSA==",
     {"lib/addon-search.mjs": "addon-search.mjs", "LICENSE": "addon-search.LICENSE"}),
    ("https://registry.npmjs.org/@xterm/addon-unicode11/-/addon-unicode11-0.9.0.tgz",
     "FxDnYcyuXhNl+XSqGZL/t0U9eiNb/q3EWT5rYkQT/zuig8Gz/VagnQANKHdDWFM2lTMk9ly0EFQxxxtZUoRetw==",
     {"lib/addon-unicode11.mjs": "addon-unicode11.mjs", "LICENSE": "addon-unicode11.LICENSE"}),
    ("https://registry.npmjs.org/@xterm/addon-webgl/-/addon-webgl-0.19.0.tgz",
     "b3fMOsyLVuCeNJWxolACEUED0vm7qC0cy4wRvf3oURSzDTYVQiGPhTnhWZwIHdvC48Y+oLhvYXnY4XDXPoJo6A==",
     {"lib/addon-webgl.mjs": "addon-webgl.mjs", "LICENSE": "addon-webgl.LICENSE"}),
    ("https://registry.npmjs.org/qrcode-generator/-/qrcode-generator-2.0.4.tgz",
     "mZSiP6RnbHl4xL2Ap5HfkjLnmxfKcPWpWe/c+5XxCuetEenqmNFf1FH/ftXPCtFG5/TDobjsjz6sSNL0Sr8Z9g==",
     {"dist/qrcode.mjs": "qrcode.mjs"}),
    ("https://github.com/subframe7536/maple-font/releases/download/v7.9/MapleMonoNL-Woff2.zip",
     "ee68eea2553fb2b5fffba69b57ecb5e5ba5dd6132785485c900e3e680ed7d221",
     {**{f"MapleMonoNL-{face}.ttf.woff2": f"MapleMonoNL-{face}.ttf.woff2"
         for face in ("Regular", "Bold", "Italic", "BoldItalic")},
      "LICENSE.txt": "MapleMono-OFL.txt"}),
)
# SHA-256 of canonical_tree(), independent of the downloaded gzip bytes.
BROWSER_SOURCE_TREES = (
    ("xtermjs/xterm.js", "f447274f430fd22513f6adbf9862d19524471c04",
     "226a7bd2e280471696c3916b0c71ec1e86021b678ee1efbcb9ba498110aabf06"),
    ("kazuhikoarase/qrcode-generator", "83b7e8fe3fddd3b0368dbafd6ce56995bd25e3c8",
     "6dd1348bb20d955c0d3206e40d5a9e8bda5809b007281679576d5ef311a62fa5"),
)
WEBVIEW_SDK = "1.0.3650.58"
WEBVIEW_NOTICES = {
    "LICENSE.txt": "0af8f1b807512aae39c2ac1aa4d0cae65cabecb6fd554b8439a5162a0d6eca55",
    "NOTICE.txt": "106423785c5b7eba0a8e61d1837f2132e9c828e20ad530f565d981c1df60dd90",
}


def command(*args, env=None):
    return subprocess.check_output(args, cwd=ROOT, env=env, encoding="utf-8")


def fetch(url):
    for attempt in range(3):
        try:
            with urlopen(url, timeout=60) as response:
                return response.read()
        except HTTPError as error:
            if error.code not in {408, 429, 500, 502, 503, 504} or attempt == 2:
                raise
        except (URLError, TimeoutError):
            if attempt == 2:
                raise
        time.sleep(2 ** attempt)


def text(data):
    return data.decode("utf-8-sig").replace("\r\n", "\n").strip()


def legal_files(root):
    """Preserve component-level notices as well as a package's root license."""
    return sorted(
        path for path in root.rglob("*")
        if path.is_file() and (
            (LEGAL_NAME.fullmatch(path.name) and path.suffix.lower() in LEGAL_SUFFIXES)
            or any(parent.name.lower() == "licenses" for parent in path.relative_to(root).parents)
        )
    )


class Notices:
    def __init__(self):
        self.texts = defaultdict(set)

    def add(self, label, data):
        body = text(data)
        if not body:
            raise ValueError(f"empty legal notice: {label}")
        self.texts[body].add(label)

    def files(self, label, root, paths):
        paths = sorted(set(paths))
        if not paths:
            raise ValueError(f"no legal notices found for {label}")
        for path in paths:
            self.add(f"{label} / {path.relative_to(root).as_posix()}", path.read_bytes())

    def write(self, output, sections):
        sections.extend(
            "\n".join(sorted(labels)) + "\n\n" + body
            for body, labels in sorted(self.texts.items(), key=lambda entry: sorted(entry[1]))
        )
        output.write_text(("\n\n" + "=" * 76 + "\n\n").join(sections) + "\n",
                          encoding="utf-8", newline="\n")


def go_notices(notices):
    modules = set()
    template = '{{with .Module}}{{if not .Main}}{{.Path}}{{"\t"}}{{.Version}}{{"\t"}}{{.Dir}}{{end}}{{end}}'
    for system, arch, _ in TARGETS:
        if system == "android":
            continue  # the app has the host program only, no server
        env = dict(os.environ, GOOS=system, GOARCH=arch, CGO_ENABLED="0")
        for line in command("go", "list", "-mod=readonly", "-deps", "-f", template,
                            "./cmd/deskway-server", env=env).splitlines():
            if line:
                modules.add(tuple(line.split("\t")))
    for name, version, directory in sorted(modules):
        root = Path(directory)
        notices.files(f"Go module {name} {version}", root, legal_files(root))

    go = json.loads(command("go", "env", "-json", "GOROOT", "GOVERSION"))
    root = Path(go["GOROOT"])
    notices.files(f"Go standard library {go['GOVERSION']}", root, [root / "LICENSE", root / "PATENTS"])
    vendor = root / "src/vendor"
    notices.files(f"Notices in Go {go['GOVERSION']} standard library vendor tree", vendor, legal_files(vendor))


def workspace_release_crates():
    selected = {}
    # Resolve each target separately. The build tools of a native Windows release have
    # Windows dependencies even though the common notice is generated on Linux.
    for _, _, target in TARGETS:
        metadata = json.loads(command("cargo", "metadata", "--locked", "--format-version", "1",
                                      "--filter-platform", target))
        nodes = {node["id"]: node for node in metadata["resolve"]["nodes"]}
        packages = {package["id"]: package for package in metadata["packages"]}
        pending = [key for key in metadata["workspace_members"]
                   if packages[key]["name"] in {"deskway-host", "deskway"}]
        seen = set()
        while pending:
            key = pending.pop()
            if key in seen:
                continue
            seen.add(key)
            package = packages[key]
            if package["source"] or (ROOT / "third_party") in Path(package["manifest_path"]).parents:
                selected[key] = package
            pending.extend(dependency["pkg"] for dependency in nodes[key]["deps"]
                           if any(kind["kind"] != "dev" for kind in dependency["dep_kinds"]))
    return sorted(selected.values(), key=lambda p: (p["name"], p["version"], p["id"]))


def upstream_revision(root):
    git = json.loads((root / ".cargo_vcs_info.json").read_text(encoding="utf-8"))["git"]
    sha = git["sha1"]
    if git.get("dirty") or not re.fullmatch(r"[0-9a-f]{40}", sha):
        raise ValueError(f"cannot pin the upstream notice for {root.name}")
    return sha


def rust_package_notices(notices, package, root, templates, fetched):
    name, version, expression = package["name"], package["version"], package.get("license")
    override = RUST_LICENSE_OVERRIDES.get(name)
    if override and ((override.versions and version not in override.versions)
                     or (override.declared and expression != override.declared)):
        override = None
    choice = override.choice if override else None
    terms = set(re.split(r"\s+(?:OR|AND)\s+|\s*/\s*", (choice or expression or "").replace("(", "").replace(")", "")))
    if not terms <= REVIEWED_RUST:
        raise ValueError(f"review new license expression for {name} {version}: {expression}")
    suffix = f"; distributed under {choice}" if choice else ""
    label = f"Rust crate {name} {version} ({expression}{suffix})"
    paths = legal_files(root)
    declared_file = package.get("license_file") or package.get("license-file")
    if declared_file:
        paths.append(root / declared_file)
    has_terms = declared_file or any(
        LICENSE_TERM_NAME.match(p.name)
        or any(parent.name.lower() == "licenses" for parent in p.relative_to(root).parents)
        for p in paths
    )
    if paths:
        notices.files(label, root, paths)
    if has_terms:
        return
    if override is None:
        raise ValueError(f"review missing license text for {label}")

    if override.repository:
        repo = (package.get("repository") or "").removeprefix("https://github.com/").removesuffix(".git")
        if repo and repo != override.repository:
            raise ValueError(f"review the changed upstream repository for {label}: {repo}")
        commit = override.revision or upstream_revision(root)
        url = f"https://raw.githubusercontent.com/{override.repository}/{commit}/{override.file}"
        if url not in fetched:
            fetched[url] = fetch(url)
        notices.add(f"{label} / {url}", fetched[url])
    elif override.file:
        data = (root / override.file).read_bytes()
        if override.required_text and override.required_text not in text(data):
            raise ValueError(f"missing the license grant in {label} / {override.file}")
        notices.add(f"{label} / {override.file}", data)
    else:
        authors = [author.split("<", 1)[0].strip() for author in package.get("authors", [])]
        attribution = ", ".join(authors)
        note = f"Published Cargo license: {expression}. Published authors: {attribution}.\n\n"
        notices.add(f"{label} / standard {choice} text", note.encode("utf-8") + (templates / f"{choice}.txt").read_bytes())
    if standard := override.standard_text:
        notices.add(f"{label} / standard {standard} text", (templates / f"{standard}.txt").read_bytes())


def vendored_rust_notices(archive, release_crates, templates, fetched):
    sources = Notices()
    vendor = archive / "vendor-rust"
    seen = set()
    patched = (root.parent for root in (archive / "third_party").glob("*/Cargo.toml"))
    for root in sorted([*vendor.iterdir(), *patched]):
        package = tomllib.loads((root / "Cargo.toml").read_text(encoding="utf-8"))["package"]
        key = package["name"], package["version"]
        if key in seen:
            raise ValueError(f"multiple vendored sources for Rust crate {key[0]} {key[1]}")
        seen.add(key)
        if key not in release_crates:
            rust_package_notices(sources, package, root, templates, fetched)
    if not seen:
        raise ValueError("the source archive has no vendored Rust crates")
    if missing := release_crates - seen:
        raise ValueError(f"missing release crates in the Rust source archive: {sorted(missing)}")
    sources.write(archive / "VENDORED-RUST-NOTICES.txt", [
        "Notices for additional Rust crates redistributed in vendor-rust",
        f"This file covers {len(seen - release_crates)} of the {len(seen)} locked third-party crates in the archive. "
        f"See THIRD-PARTY-NOTICES.txt for the other {len(release_crates)} crates used in the release build.",
    ])


def rust_notices(notices, archive):
    rust = command("rustc", "--version").strip()
    docs = Path(command("rustc", "--print", "sysroot").strip()) / "share/doc/rust"
    templates = docs / "licenses"
    fetched = {}
    release_crates = set()
    for package in workspace_release_crates():
        key = package["name"], package["version"]
        if key in release_crates:
            raise ValueError(f"multiple release sources for Rust crate {key[0]} {key[1]}")
        release_crates.add(key)
        root = Path(package["manifest_path"]).parent
        rust_package_notices(notices, package, root, templates, fetched)
        if package["name"] == "webview2-com-sys":
            webview_notices(notices, root)
    vendored_rust_notices(archive, release_crates, templates, fetched)
    html = (docs / "COPYRIGHT-library.html").read_text(encoding="utf-8")
    parser = LibraryCopyright()
    parser.feed(html)
    notices.add(f"{rust} / Standard library copyrights", "".join(parser.parts).encode("utf-8"))
    notices.files(f"{rust} / Standard library license texts", docs, docs.glob("licenses/*.txt"))


class LibraryCopyright(HTMLParser):
    """Keep the text of the Rust standard-library copyright and license report."""

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.parts = []

    def handle_data(self, data):
        self.parts.append(data)


def webview_notices(notices, root):
    package = f"microsoft.web.webview2.{WEBVIEW_SDK}"
    url = f"https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/{WEBVIEW_SDK}/{package}.nupkg"
    with zipfile.ZipFile(io.BytesIO(fetch(url))) as archive:
        for arch in ("arm64", "x64", "x86"):
            for name in ("WebView2LoaderStatic.lib", "WebView2Loader.dll.lib", "WebView2Loader.dll"):
                path = f"{arch}/{name}"
                if (root / path).read_bytes() != archive.read(f"build/native/{path}"):
                    raise ValueError(f"review SDK notices for the changed WebView2 Loader {path}")
        for filename, expected in WEBVIEW_NOTICES.items():
            data = archive.read(filename)
            if hashlib.sha256(data).hexdigest() != expected:
                raise ValueError(f"unexpected WebView2 SDK {filename}")
            notices.add(f"Microsoft WebView2 Loader {WEBVIEW_SDK} / {filename}", data)


def canonical_tree(data, prefix):
    """Normalize a GitHub source tree without relying on gzip or tar header metadata."""
    output = io.BytesIO()
    with tarfile.open(fileobj=io.BytesIO(data), mode="r:gz") as upstream, \
            tarfile.open(fileobj=output, mode="w", format=tarfile.GNU_FORMAT) as tree:
        files = {}
        roots = set()
        for member in upstream:
            if member.isdir():
                continue
            root, separator, path = member.name.partition("/")
            if not (member.isfile() and root and separator) or any(
                part in {"", ".", ".."} for part in path.split("/")
            ) or "\\" in path or path in files:
                raise ValueError(f"unexpected member of a GitHub source archive: {member.name}")
            roots.add(root)
            files[path] = member
        if len(roots) != 1:
            raise ValueError("expected one nonempty GitHub source tree")
        for path, member in sorted(files.items()):
            info = tarfile.TarInfo(f"{prefix}/{path}")
            info.mode = 0o755 if member.mode & 0o111 else 0o644
            info.size = member.size
            tree.addfile(info, upstream.extractfile(member))
    return output.getvalue()


def github_source(repo, commit, expected, sources):
    prefix = f"{repo.split('/')[1]}-{commit}"
    url = f"https://codeload.github.com/{repo}/tar.gz/{commit}"
    tree = canonical_tree(fetch(url), prefix)
    if hashlib.sha256(tree).hexdigest() != expected:
        raise ValueError(f"source tree checksum mismatch: {url}")
    sources.mkdir(parents=True, exist_ok=True)
    with (sources / f"{prefix}.tar.gz").open("wb") as output:
        with gzip.GzipFile(filename="", fileobj=output, mode="wb", mtime=0) as packed:
            packed.write(tree)


def browser_notices(notices, sources):
    static = ROOT / "web/static"
    vendor = static / "vendor"
    notices.files("Vendored browser assets (see web/static/vendor/README.md)",
                  vendor, vendor.glob("*.LICENSE"))
    notices.files("Inter Variable font", static / "fonts", [static / "fonts/Inter-OFL.txt"])
    notices.files("Maple Mono NL v7.9 font", static / "fonts", [static / "fonts/MapleMono-OFL.txt"])
    sources.mkdir(parents=True, exist_ok=True)
    for url, integrity, files in BROWSER_ARCHIVES:
        data = fetch(url)
        is_zip = url.endswith(".zip")
        digest = (hashlib.sha256(data).hexdigest() if is_zip
                  else base64.b64encode(hashlib.sha512(data).digest()).decode("ascii"))
        if digest != integrity:
            raise ValueError(f"browser source archive integrity mismatch: {url}")
        destination = static / "fonts" if is_zip else vendor
        with (zipfile.ZipFile(io.BytesIO(data)) if is_zip else tarfile.open(fileobj=io.BytesIO(data), mode="r:gz")) as archive:
            for member, local in files.items():
                upstream = archive.read(member) if is_zip else archive.extractfile("package/" + member).read()
                vendored = (destination / local).read_bytes()
                if not is_zip:
                    upstream = upstream.replace(b"\r\n", b"\n")
                    vendored = vendored.replace(b"\r\n", b"\n")
                if upstream != vendored:
                    raise ValueError(f"{local} no longer matches {url}; update the source archive record")
        (sources / url.rsplit("/", 1)[1]).write_bytes(data)
    for repo, commit, expected in BROWSER_SOURCE_TREES:
        github_source(repo, commit, expected, sources)


def debian_sources(archive):
    """Copy the pinned base's exact Debian source packages into our release."""
    lock = json.loads((ROOT / "scripts/distroless-source.json").read_text(encoding="utf-8"))
    dockerfile = (ROOT / "deploy/docker/Dockerfile").read_text(encoding="utf-8")
    if f"FROM {lock['image']}" not in dockerfile.splitlines():
        raise ValueError("review Debian source pins for the changed Distroless base")
    destination = archive / "third_party/debian"
    snapshot = "https://snapshot.debian.org/file/"
    index = [f"Debian source packages for {lock['image']}", ""]
    for name, package in sorted(lock["packages"].items()):
        version = package["version"]
        source = destination / name
        source.mkdir(parents=True)
        descriptor = package["dsc"]
        dsc = fetch(snapshot + descriptor["snapshot_sha1"])
        if hashlib.sha256(dsc).hexdigest() != descriptor["sha256"]:
            raise ValueError(f"Debian source descriptor checksum mismatch for {name} {version}")
        lines = dsc.decode("utf-8").splitlines()
        if f"Source: {name}" not in lines or f"Version: {version}" not in lines:
            raise ValueError(f"unexpected Debian source descriptor for {name} {version}")
        entries = {}
        for line in lines[lines.index("Checksums-Sha256:") + 1:]:
            if not line.startswith(" "):
                break
            digest, size, filename = line.split()
            entries[filename] = (digest, int(size))
        file_ids = package["file_snapshot_sha1"]
        if not entries or entries.keys() != file_ids.keys():
            raise ValueError(f"incomplete Debian source pins for {name} {version}")
        (source / f"{name}_{version}.dsc").write_bytes(dsc)
        for filename, (digest, size) in entries.items():
            data = fetch(snapshot + file_ids[filename])
            if len(data) != size or hashlib.sha256(data).hexdigest() != digest:
                raise ValueError(f"Debian source checksum mismatch for {filename}")
            (source / filename).write_bytes(data)
        index.append(f"{name} {version} / {name}/{name}_{version}.dsc")
    (destination / "SOURCE-INDEX.txt").write_text("\n".join(index) + "\n", encoding="utf-8", newline="\n")


def main():
    args = argparse.ArgumentParser(description=__doc__)
    args.add_argument("--output", type=Path, required=True)
    args.add_argument("--source-archive", type=Path, required=True,
                      help="staged source tree, with vendor-rust already populated by cargo vendor")
    args.add_argument("--source-url", required=True)
    args.add_argument("--commit", required=True)
    options = args.parse_args()
    notices = Notices()
    notices.add("Deskway / GNU Affero General Public License v3.0", (ROOT / "LICENSE").read_bytes())
    go_notices(notices)
    archive = options.source_archive
    rust_notices(notices, archive)
    browser_notices(notices, archive / "third_party/browser")
    # Not in any release: the Linux host downloads it for its virtual desktop, on terms that ask
    # for this text wherever license information is shown.
    openh264 = ROOT / "third_party/openh264"
    notices.files("OpenH264 Video Codec provided by Cisco Systems, Inc.", openh264, [openh264 / "BINARY_LICENSE.txt"])
    debian_sources(archive)
    notices.write(options.output, [
        "Deskway release licenses and corresponding source",
        "Deskway is licensed under the GNU Affero General Public License, version 3.\n"
        "It is provided without warranty. You may redistribute it under that license.",
        f"Release commit: {options.commit}\nRelease source archive, dependency sources and build scripts:\n{options.source_url}",
        "This common notice covers the official Windows, macOS, Linux and Android release family.\n"
        "An individual product or architecture uses a subset of the listed components.",
        "See VENDORED-RUST-NOTICES.txt in the source archive for additional vendored Rust crates.\n"
        "The container retains its base-image copyright files under /usr/share/doc.\n"
        "The exact Debian source packages are under third_party/debian in the source archive.",
    ])


if __name__ == "__main__":
    main()
