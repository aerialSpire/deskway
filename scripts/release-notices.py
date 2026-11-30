#!/usr/bin/env python3
"""Collect notices for Deskway's official release targets using the locked build graphs."""

import argparse
import base64
from collections import defaultdict
import hashlib
from html.parser import HTMLParser
import io
import json
import os
from pathlib import Path
import re
import subprocess
import tarfile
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
BROWSER_SOURCE_TREES = (
    ("xtermjs/xterm.js", "f447274f430fd22513f6adbf9862d19524471c04",
     "82337f91a9df63998d89ba906389d5152a2e8278b558ea72c5dec25ec93a591e"),
    ("kazuhikoarase/qrcode-generator", "83b7e8fe3fddd3b0368dbafd6ce56995bd25e3c8",
     "6e13fb9bc422bf6e0ef8f440ea504896bd55a0a87e6d1805cc0bbfae228c5503"),
)
WEBVIEW_SDK = "1.0.3650.58"
WEBVIEW_NOTICES = {
    "LICENSE.txt": "0af8f1b807512aae39c2ac1aa4d0cae65cabecb6fd554b8439a5162a0d6eca55",
    "NOTICE.txt": "106423785c5b7eba0a8e61d1837f2132e9c828e20ad530f565d981c1df60dd90",
}


def command(*args, env=None):
    return subprocess.check_output(args, cwd=ROOT, env=env, encoding="utf-8")


def fetch(url):
    with urlopen(url, timeout=60) as response:
        return response.read()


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

    def write(self, output, source_url, commit):
        sections = [
            "Deskway release licenses and corresponding source",
            "Deskway is licensed under the GNU Affero General Public License, version 3.\n"
            "It is provided without warranty. You may redistribute it under that license.",
            f"Release commit: {commit}\nCorresponding source, including dependency sources and build scripts:\n{source_url}",
            "This common notice covers the official Windows, macOS and Linux release family.\n"
            "An individual product or architecture uses a subset of the listed components.\n"
            "The container retains its base-image copyright files under /usr/share/doc.\n"
            "Exact Debian base package source links are in docs/release-licenses.md in the source archive.",
        ]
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


def rust_notices(notices):
    fetched = {}
    for package in workspace_release_crates():
        name, version, expression = package["name"], package["version"], package["license"]
        terms = set(re.split(r"\s+(?:OR|AND)\s+|\s*/\s*", (expression or "").replace("(", "").replace(")", "")))
        if not terms <= REVIEWED_RUST:
            raise ValueError(f"review new license expression for {name} {version}: {expression}")
        root = Path(package["manifest_path"]).parent
        label = f"Rust crate {name} {version} ({expression})"
        paths = legal_files(root)
        if package["license_file"]:
            paths.append(root / package["license_file"])
        if paths:
            notices.files(label, root, paths)
        else:
            repo = (package["repository"] or "").removeprefix("https://github.com/").removesuffix(".git")
            if repo not in UPSTREAM_LEGAL:
                raise ValueError(f"review missing license text for {label}")
            vcs = json.loads((root / ".cargo_vcs_info.json").read_text(encoding="utf-8"))
            commit = vcs["git"]["sha1"]
            if vcs["git"].get("dirty") or not re.fullmatch(r"[0-9a-f]{40}", commit):
                raise ValueError(f"cannot pin the upstream notice for {label}")
            url = f"https://raw.githubusercontent.com/{repo}/{commit}/{UPSTREAM_LEGAL[repo]}"
            if url not in fetched:
                fetched[url] = fetch(url)
            notices.add(f"{label} / {url}", fetched[url])
        if name == "webview2-com-sys":
            webview_notices(notices, root)

    rust = command("rustc", "--version").strip()
    docs = Path(command("rustc", "--print", "sysroot").strip()) / "share/doc/rust"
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
        url = f"https://codeload.github.com/{repo}/tar.gz/{commit}"
        data = fetch(url)
        if hashlib.sha256(data).hexdigest() != expected:
            raise ValueError(f"browser source tree checksum mismatch: {url}")
        (sources / f"{repo.split('/')[1]}-{commit}.tar.gz").write_bytes(data)


def main():
    args = argparse.ArgumentParser(description=__doc__)
    args.add_argument("--output", type=Path, required=True)
    args.add_argument("--browser-sources", type=Path, required=True)
    args.add_argument("--source-url", required=True)
    args.add_argument("--commit", required=True)
    options = args.parse_args()
    notices = Notices()
    notices.add("Deskway / GNU Affero General Public License v3.0", (ROOT / "LICENSE").read_bytes())
    go_notices(notices)
    rust_notices(notices)
    browser_notices(notices, options.browser_sources)
    notices.write(options.output, options.source_url, options.commit)


if __name__ == "__main__":
    main()
