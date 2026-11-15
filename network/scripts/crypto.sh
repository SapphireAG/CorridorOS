#!/usr/bin/env bash
# Crypto material (cryptogen) and the channel genesis block (configtxgen). Local, synthetic identities.
source /network/scripts/lib.sh
cd /network

if [ -d organizations/peerOrganizations ]; then
  step "crypto material exists, keeping it"
else
  step "generating crypto material for 4 orgs + orderer"
  cryptogen generate --config=crypto-config.yaml --output=organizations
fi

mkdir -p channel-artifacts
if [ ! -f channel-artifacts/$CHANNEL.block ]; then
  step "creating the genesis block for channel '$CHANNEL'"
  configtxgen -configPath /network -profile CorridorChannel -outputBlock channel-artifacts/$CHANNEL.block -channelID $CHANNEL
fi
