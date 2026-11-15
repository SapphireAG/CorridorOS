#!/usr/bin/env bash
# Package the chaincode as a service: the package holds only the address of the chaincode server.
# The tar is reproducible (fixed mtime and owner), so the package id is stable across runs.
source /network/scripts/lib.sh
cd /network

PKG=channel-artifacts/$CC_NAME.tar.gz
if [ ! -f "$PKG" ]; then
  step "packaging chaincode '$CC_NAME' (ccaas)"
  work=$(mktemp -d)
  printf '{"address":"corridor-cc:9999","dial_timeout":"10s","tls_required":false}\n' > "$work/connection.json"
  printf '{"type":"ccaas","label":"%s_%s"}\n' "$CC_NAME" "$CC_VERSION" > "$work/metadata.json"
  tarit() { tar --sort=name --mtime='@0' --owner=0 --group=0 --numeric-owner -C "$work" -czf "$@"; }
  tarit "$work/code.tar.gz" connection.json
  tarit "$PKG" metadata.json code.tar.gz
  rm -rf "$work"
fi
peer lifecycle chaincode calculatepackageid "$PKG" > channel-artifacts/package-id
echo "package id: $(cat channel-artifacts/package-id)"
