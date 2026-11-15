#!/usr/bin/env bash
# Install, approve (all four orgs) and commit the chaincode definition with the pvpTerms collection.
source /network/scripts/lib.sh
cd /network

PKG=channel-artifacts/$CC_NAME.tar.gz
PKG_ID=$(cat channel-artifacts/package-id)
COLLECTIONS=/chaincode/collections_config.json

for org in "${ORGS[@]}"; do
  as_org "$org"
  step "install on peer0.$org"
  if peer lifecycle chaincode queryinstalled 2>/dev/null | grep -q "$PKG_ID"; then echo "already installed"; else retry peer lifecycle chaincode install "$PKG"; fi
done

as_org adbankin
if peer lifecycle chaincode querycommitted -C $CHANNEL -n $CC_NAME >/dev/null 2>&1; then
  step "chaincode '$CC_NAME' is already committed on '$CHANNEL'"
  peer lifecycle chaincode querycommitted -C $CHANNEL -n $CC_NAME
  exit 0
fi

for org in "${ORGS[@]}"; do
  as_org "$org"
  step "approve for ${MSP[$org]}"
  retry peer lifecycle chaincode approveformyorg -o $ORDERER --tls --cafile $ORDERER_CA \
    -C $CHANNEL -n $CC_NAME -v $CC_VERSION --sequence $CC_SEQUENCE --package-id "$PKG_ID" \
    --signature-policy "$CC_POLICY" --collections-config $COLLECTIONS
done

as_org adbankin
step "commit readiness"
peer lifecycle chaincode checkcommitreadiness -C $CHANNEL -n $CC_NAME -v $CC_VERSION --sequence $CC_SEQUENCE \
  --signature-policy "$CC_POLICY" --collections-config $COLLECTIONS

step "commit (endorsed by all four peers)"
peers=()
for org in "${ORGS[@]}"; do peers+=(--peerAddresses "peer0.$org.corridor:${PORT[$org]}" --tlsRootCertFiles "$(tlsca "$org")"); done
retry peer lifecycle chaincode commit -o $ORDERER --tls --cafile $ORDERER_CA -C $CHANNEL -n $CC_NAME \
  -v $CC_VERSION --sequence $CC_SEQUENCE --signature-policy "$CC_POLICY" --collections-config $COLLECTIONS "${peers[@]}"
peer lifecycle chaincode querycommitted -C $CHANNEL -n $CC_NAME
