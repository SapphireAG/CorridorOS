# The corridor chaincode as a service (CCaaS). Build `pnpm --filter @corridor/chaincode build` first.
# Runs natively (arm64 or amd64); the peers dial it at corridor-cc:9999.
FROM node:22-alpine
WORKDIR /cc
COPY dist/ ./
RUN npm install --omit=dev --no-audit --no-fund && npm cache clean --force
USER node
EXPOSE 9999
CMD ["sh", "-c", "exec node_modules/.bin/fabric-chaincode-node server --chaincode-address=$CHAINCODE_SERVER_ADDRESS --chaincode-id=$CHAINCODE_ID"]
