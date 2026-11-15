#!/usr/bin/env bash
# Shared settings for the scripts that run inside the fabric-tools container (see network.mjs).
set -euo pipefail

CHANNEL=corridor
CC_NAME=corridor
CC_VERSION=1.0
CC_SEQUENCE=1
# Chaincode-level policy: a majority of the three banks. The Auditor never endorses. Token balances and
# PvP records carry stricter key-level policies set by the chaincode itself (see chaincode/corridor).
CC_POLICY="OutOf(2,'ADBankINMSP.peer','BuyerBankSGMSP.peer','FXProviderMSP.peer')"

ORGS=(adbankin buyerbanksg fxprovider auditor)
declare -A MSP=([adbankin]=ADBankINMSP [buyerbanksg]=BuyerBankSGMSP [fxprovider]=FXProviderMSP [auditor]=AuditorMSP)
declare -A PORT=([adbankin]=7051 [buyerbanksg]=8051 [fxprovider]=9051 [auditor]=10051)

ORG_DIR=/network/organizations
ORDERER=orderer.orderer.corridor:7050
ORDERER_ADMIN=orderer.orderer.corridor:7053
ORDERER_CA=$ORG_DIR/ordererOrganizations/orderer.corridor/tlsca/tlsca.orderer.corridor-cert.pem
ORDERER_TLS=$ORG_DIR/ordererOrganizations/orderer.corridor/orderers/orderer.orderer.corridor/tls

tlsca() { echo "$ORG_DIR/peerOrganizations/$1.corridor/tlsca/tlsca.$1.corridor-cert.pem"; }

# Act as an organisation's admin against its own peer.
as_org() {
  local org=$1
  export CORE_PEER_TLS_ENABLED=true
  export CORE_PEER_LOCALMSPID=${MSP[$org]}
  export CORE_PEER_TLS_ROOTCERT_FILE=$(tlsca "$org")
  export CORE_PEER_MSPCONFIGPATH=$ORG_DIR/peerOrganizations/$org.corridor/users/Admin@$org.corridor/msp
  export CORE_PEER_ADDRESS=peer0.$org.corridor:${PORT[$org]}
}

# Retry a command: peers and the orderer take a while to start, especially under emulation.
retry() {
  local n=0
  until "$@"; do
    n=$((n + 1))
    if [ "$n" -ge 20 ]; then echo "giving up after $n attempts: $*" >&2; return 1; fi
    sleep 3
  done
}

step() { printf '\n==> %s\n' "$*"; }
