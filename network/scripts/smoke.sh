#!/usr/bin/env bash
# Prove the chaincode answers on every org's peer. Network:get before seeding returns NOT_CONFIGURED.
source /network/scripts/lib.sh
for org in "${ORGS[@]}"; do
  as_org "$org"
  out=$(peer chaincode query -C $CHANNEL -n $CC_NAME -c '{"Args":["Network:get"]}' 2>&1 || true)
  if echo "$out" | grep -qE 'CORRIDOR:NOT_CONFIGURED|"members"'; then
    echo "peer0.$org: chaincode answers ($(echo "$out" | grep -qE '"members"' && echo configured || echo 'not configured yet'))"
  else
    echo "peer0.$org: $out"; exit 1
  fi
done
