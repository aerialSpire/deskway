#!/usr/bin/env bash
# Build the corresponding source and the notices shared by all official release jobs.
set -euo pipefail

repo=$1 tag=$2 revision=$3 out=$4
cd -- "$(dirname -- "$0")/.."
[[ "$repo" =~ ^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$ && "$revision" =~ ^[0-9a-f]{40}$ ]]
git check-ref-format "refs/tags/$tag"
[[ "$tag" =~ ^v[0-9][0-9A-Za-z.-]*$ ]]
[[ "$(git rev-parse HEAD)" == "$revision" ]]
mkdir -p -- "$out"
out=$(cd -- "$out" && pwd)
stamp=$(git show -s --format=%ct "$revision")
stage=$(mktemp -d)
trap 'rm -rf -- "$stage"' EXIT
name="deskway-source-$tag"
src="$stage/$name"
git archive --format=tar --prefix="$name/" "$revision" | tar -xf - -C "$stage"

(
    cd -- "$src"
    sh scripts/set-version.sh "$tag"
    printf '%s\n' "Commit: $revision" "Tag: $tag" "$(go version)" "$(rustc --version)" > RELEASE-BUILD.txt
    go mod vendor
    mkdir -p .cargo
    cargo vendor --locked --versioned-dirs vendor-rust > .cargo/config.toml
    cargo metadata --offline --locked --format-version 1 >/dev/null
)

python3 scripts/release-notices.py --output "$out/THIRD-PARTY-NOTICES.txt" \
    --source-archive "$src" \
    --source-url "https://github.com/$repo/releases/download/$tag/$name.tar.gz" \
    --commit "$revision"
test -s "$src/VENDORED-RUST-NOTICES.txt"
for patch in "$src"/third_party/*/Cargo.toml; do
    test -f "$patch" || continue
    dir=${patch%/*}
    test -s "$dir/LICENSE-APACHE"
    test -s "$dir/LICENSE-MIT"
    test -s "$dir/README.deskway.md"
done
test -s "$src/third_party/debian/SOURCE-INDEX.txt"
install -m 644 "$out/THIRD-PARTY-NOTICES.txt" "$src/web/static/legal/THIRD-PARTY-NOTICES.txt"
install -m 644 "$out/THIRD-PARTY-NOTICES.txt" "$src/"

tar --sort=name --format=gnu --owner=0 --group=0 --numeric-owner --mtime="@$stamp" -cf - -C "$stage" "$name" |
    gzip -n > "$out/$name.tar.gz"
