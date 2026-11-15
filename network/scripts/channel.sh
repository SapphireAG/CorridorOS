#!/usr/bin/env bash
# Join the orderer and the four peers to the channel (channel participation API, no system channel).
source /network/scripts/lib.sh
cd /network

orderer_has_channel() {
  osnadmin channel list -o $ORDERER_ADMIN --ca-file $ORDERER_CA \
    --client-cert $ORDERER_TLS/server.crt --client-key $ORDERER_TLS/server.key 2>/dev/null | grep -q "\"name\": \"$CHANNEL\""
}
orderer_join() {
  osnadmin channel join --channelID $CHANNEL --config-block channel-artifacts/$CHANNEL.block -o $ORDERER_ADMIN \
    --ca-file $ORDERER_CA --client-cert $ORDERER_TLS/server.crt --client-key $ORDERER_TLS/server.key
}

step "orderer joins '$CHANNEL'"
if orderer_has_channel; then echo "already joined"; else retry orderer_join; fi
# osnadmin can exit 0 when the orderer drops the connection, so check the result.
retry orderer_has_channel || { echo "the orderer did not join '$CHANNEL'" >&2; exit 1; }

for org in "${ORGS[@]}"; do
  as_org "$org"
  step "peer0.$org joins '$CHANNEL'"
  if peer channel getinfo -c $CHANNEL >/dev/null 2>&1; then echo "already joined"; else retry peer channel join -b channel-artifacts/$CHANNEL.block; fi
done
