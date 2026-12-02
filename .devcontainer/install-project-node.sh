#!/usr/bin/env bash
# Installs the project Node.js into the sandbox image (Dockerfile, PROJECT_NODE_VERSION).
#   install-project-node.sh <major | x.y.z | empty> <directory>
# Empty: nothing to do (the image's Node runs everything). The tarball is verified against the
# SHASUMS256.txt published next to it on nodejs.org.
set -euo pipefail
version="${1:-}"
dest="${2:?destination directory}"
[ -n "${version}" ] || exit 0
case "$(dpkg --print-architecture)" in
  amd64) arch=x64 ;;
  arm64) arch=arm64 ;;
  *) echo "install-project-node: unsupported architecture $(dpkg --print-architecture)" >&2; exit 1 ;;
esac
case "${version}" in
  v*) version="${version#v}" ;;
esac
if [[ "${version}" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
  dir="v${version}"
elif [[ "${version}" =~ ^[0-9]+$ ]]; then
  dir="latest-v${version}.x"
else
  echo "install-project-node: PROJECT_NODE_VERSION must be a major (14) or x.y.z, not '${version}'" >&2
  exit 1
fi
base="https://nodejs.org/dist/${dir}"
work="$(mktemp -d)"
trap 'rm -rf "${work}"' EXIT
curl -fsSL -o "${work}/SHASUMS256.txt" "${base}/SHASUMS256.txt"
file="$(grep -oE "node-v[0-9]+\.[0-9]+\.[0-9]+-linux-${arch}\.tar\.gz" "${work}/SHASUMS256.txt" | head -n 1)"
[ -n "${file}" ] || { echo "install-project-node: no linux-${arch} build in ${base}" >&2; exit 1; }
curl -fsSL -o "${work}/${file}" "${base}/${file}"
(cd "${work}" && grep " ${file}\$" SHASUMS256.txt | sha256sum -c -)
mkdir -p "${dest}"
tar -xzf "${work}/${file}" -C "${dest}" --strip-components=1 --no-same-owner
"${dest}/bin/node" --version
