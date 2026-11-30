#!/usr/bin/env python3
"""Collect notices for Deskway's official release targets using the locked build graphs."""

import argparse
import base64
from collections import defaultdict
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
)
LEGAL_NAME = re.compile(
    r"^(?:licen[cs]es?|copying|copyright|notice|patents|unlicense|legal|authors|contributors)(?:[ ._-].*)?$",
    re.IGNORECASE,
)
LEGAL_SUFFIXES = {"", ".0", ".1", ".md", ".rst", ".txt", ".html"}
# Each choice that is used has a public license in the release notice. Compound
# licenses retain their upstream terms, including MPL file-level source obligations.
REVIEWED_RUST = {
    "0BSD", "Apache-2.0", "Apache-2.0 WITH LLVM-exception", "BSD-2-Clause",
    "BSD-3-Clause", "CC0-1.0", "IJG", "ISC", "MIT", "MIT-0", "MPL-2.0",
    "Unicode-3.0", "Unlicense", "Zlib",
}
# These publishers keep the legal terms at the monorepo root, outside published crates.
UPSTREAM_LEGAL = {
    "madsmtm/objc2": "LICENSE.md",
    "algesten/str0m": "LICENSE-MIT.txt",
    "wravery/webview2-rs": "LICENSE",
    "rusticata/asn1-rs": "LICENSE-MIT",
    "OpenByteDev/dlopen2": "LICENSE",
    "jni-rs/jni-sys": "LICENSE-MIT",
    "servo/html5ever": "LICENSE-MIT",
    "servo/servo": "LICENSE",
    "rust-mobile/ndk": "LICENSE-MIT",
    "rust-windowing/android-ndk-rs": "LICENSE-MIT",
    "sfackler/rust-phf": "LICENSE",
}
# These releases explicitly declare their license, but omit the standard text.
# Keep their published attribution and add the verbatim license terms.
PUBLISHED_LICENSE_TEXT = {
    ("cesu8", "1.1.0", "Apache-2.0/MIT"): "Apache-2.0",
    ("convert_case", "0.4.0", "MIT"): "MIT",
    ("fxhash", "0.2.1", "Apache-2.0/MIT"): "Apache-2.0",
    ("mac", "0.1.1", "MIT/Apache-2.0"): "Apache-2.0",
}
EFI_LICENSE = "MIT OR Apache-2.0 OR LGPL-2.1-or-later"
WINAPI_GIT = "796a8e6c2971dc2ff1bcff166e6671284f9b5b6b"
WINAPI_IMPORTS = {
    "winapi-i686-pc-windows-gnu": "i686",
    "winapi-x86_64-pc-windows-gnu": "x86_64",
}
BROWSER_ARCHIVES = (
    ("https://registry.npmjs.org/@xterm/xterm/-/xterm-6.0.0.tgz",
     "TQwDdQGtwwDt+2cgKDLn0IRaSxYu1tSUjgKarSDkUM0ZNiSRXFpjxEsvc/Zgc5kq5omJ+V0a8/kIM2WD3sMOYg==",
     {"lib/xterm.mjs": "xterm.mjs", "css/xterm.css": "xterm.css", "LICENSE": "xterm.LICENSE"}),
    ("https://registry.npmjs.org/@xterm/addon-fit/-/addon-fit-0.11.0.tgz",
     "jYcgT6xtVYhnhgxh3QgYDnnNMYTcf8ElbxxFzX0IZo+vabQqSPAjC3c1wJrKB5E19VwQei89QCiZZP86DCPF7g==",
     {"lib/addon-fit.mjs": "addon-fit.mjs", "LICENSE": "addon-fit.LICENSE"}),
    ("https://registry.npmjs.org/qrcode-generator/-/qrcode-generator-2.0.4.tgz",
     "mZSiP6RnbHl4xL2Ap5HfkjLnmxfKcPWpWe/c+5XxCuetEenqmNFf1FH/ftXPCtFG5/TDobjsjz6sSNL0Sr8Z9g==",
     {"dist/qrcode.mjs": "qrcode.mjs"}),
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
            if package["source"]:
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
    choice = PUBLISHED_LICENSE_TEXT.get((name, version, expression))
    efi = name == "r-efi" and version in {"5.3.0", "6.0.0"} and expression == EFI_LICENSE
    if efi:
        choice = "MIT"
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
        re.match(r"licen[cs]e|copying|unlicense", p.name, re.I)
        or any(parent.name.lower() == "licenses" for parent in p.relative_to(root).parents)
        for p in paths
    )
    if paths:
        notices.files(label, root, paths)
    if has_terms:
        return
    if efi:
        if "Permission is hereby granted" not in (root / "AUTHORS").read_text(encoding="utf-8"):
            raise ValueError(f"missing the MIT grant in {label}")
        return
    if choice:
        authors = [author.split("<", 1)[0].strip() for author in package.get("authors", [])]
        attribution = ", ".join(authors)
        note = f"Published Cargo license: {expression}. Published authors: {attribution}.\n\n"
        notices.add(f"{label} / standard {choice} text", note.encode("utf-8") + (templates / f"{choice}.txt").read_bytes())
        return

    repo = (package.get("repository") or "").removeprefix("https://github.com/").removesuffix(".git")
    if name == "libappindicator-sys" and version == "0.9.0":
        # The sys crate and the root libappindicator crate use the same upstream commit.
        repo, filename = "tauri-apps/libappindicator-rs", "LICENSE-MIT"
        commit = upstream_revision(root)
    elif name in WINAPI_IMPORTS and version == "0.4.0":
        repo, filename = "retep998/winapi-rs", f"{WINAPI_IMPORTS[name]}/LICENSE-MIT"
        commit = WINAPI_GIT
    elif repo in UPSTREAM_LEGAL:
        filename = UPSTREAM_LEGAL[repo]
        commit = upstream_revision(root)
    else:
        raise ValueError(f"review missing license text for {label}")
    url = f"https://raw.githubusercontent.com/{repo}/{commit}/{filename}"
    if url not in fetched:
        fetched[url] = fetch(url)
    notices.add(f"{label} / {url}", fetched[url])
    if repo == "madsmtm/objc2":
        # The upstream document states the applicable grant and refers to the MIT text.
        notices.add(f"{label} / standard MIT text", (templates / "MIT.txt").read_bytes())


def vendored_rust_notices(archive, templates, fetched):
    sources = Notices()
    vendor = archive / "vendor-rust"
    crates = sorted(vendor.iterdir())
    if not crates:
        raise ValueError("the source archive has no vendored Rust crates")
    for root in crates:
        package = tomllib.loads((root / "Cargo.toml").read_text(encoding="utf-8"))["package"]
        rust_package_notices(sources, package, root, templates, fetched)
    sources.write(archive / "VENDORED-RUST-NOTICES.txt", [
        "Notices for the Rust crates redistributed in vendor-rust",
        f"This archive contains {len(crates)} locked crates. This inventory includes "
        "packages used only by tests, build tools or targets outside the official binary release.",
    ])


def rust_notices(notices, archive):
    rust = command("rustc", "--version").strip()
    docs = Path(command("rustc", "--print", "sysroot").strip()) / "share/doc/rust"
    templates = docs / "licenses"
    fetched = {}
    for package in workspace_release_crates():
        root = Path(package["manifest_path"]).parent
        rust_package_notices(notices, package, root, templates, fetched)
        if package["name"] == "webview2-com-sys":
            webview_notices(notices, root)
    if archive is not None:
        vendored_rust_notices(archive, templates, fetched)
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
    sources.mkdir(parents=True, exist_ok=True)
    for url, integrity, files in BROWSER_ARCHIVES:
        data = fetch(url)
        if base64.b64encode(hashlib.sha512(data).digest()).decode("ascii") != integrity:
            raise ValueError(f"browser source archive integrity mismatch: {url}")
        with tarfile.open(fileobj=io.BytesIO(data), mode="r:gz") as archive:
            for member, local in files.items():
                upstream = archive.extractfile("package/" + member).read()
                if upstream.replace(b"\r\n", b"\n") != (vendor / local).read_bytes().replace(b"\r\n", b"\n"):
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
        dsc_id, checksum = package["dsc"]
        dsc = fetch(snapshot + dsc_id)
        if hashlib.sha256(dsc).hexdigest() != checksum:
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
        if not entries or entries.keys() != package["files"].keys():
            raise ValueError(f"incomplete Debian source pins for {name} {version}")
        (source / f"{name}_{version}.dsc").write_bytes(dsc)
        for filename, (digest, size) in entries.items():
            data = fetch(snapshot + package["files"][filename])
            if len(data) != size or hashlib.sha256(data).hexdigest() != digest:
                raise ValueError(f"Debian source checksum mismatch for {filename}")
            (source / filename).write_bytes(data)
        index.append(f"{name} {version} / {name}/{name}_{version}.dsc")
    (destination / "SOURCE-INDEX.txt").write_text("\n".join(index) + "\n", encoding="utf-8", newline="\n")


def main():
    args = argparse.ArgumentParser(description=__doc__)
    args.add_argument("--output", type=Path, required=True)
    args.add_argument("--browser-sources", type=Path, required=True)
    args.add_argument("--source-archive", type=Path,
                      help="staged source tree, with vendor-rust already populated by cargo vendor")
    args.add_argument("--source-url", required=True)
    args.add_argument("--commit", required=True)
    options = args.parse_args()
    notices = Notices()
    notices.add("Deskway / GNU Affero General Public License v3.0", (ROOT / "LICENSE").read_bytes())
    go_notices(notices)
    rust_notices(notices, options.source_archive)
    browser_notices(notices, options.browser_sources)
    sections = [
        "Deskway release licenses and corresponding source",
        "Deskway is licensed under the GNU Affero General Public License, version 3.\n"
        "It is provided without warranty. You may redistribute it under that license.",
        f"Release commit: {options.commit}\nRelease source archive, dependency sources and build scripts:\n{options.source_url}",
        "This common notice covers the official Windows, macOS and Linux release family.\n"
        "An individual product or architecture uses a subset of the listed components.",
    ]
    if options.source_archive is not None:
        debian_sources(options.source_archive)
        sections.append(
            "See VENDORED-RUST-NOTICES.txt in the source archive for all redistributed Rust crates.\n"
            "The container retains its base-image copyright files under /usr/share/doc.\n"
            "The exact Debian source packages are under third_party/debian in the source archive."
        )
    notices.write(options.output, sections)


if __name__ == "__main__":
    main()
