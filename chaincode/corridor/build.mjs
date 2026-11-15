/* global console */
// Builds the deployable chaincode package in dist/:
//   dist/index.js      one CommonJS bundle: the contracts, @corridor/ledger, @corridor/core and zod
//   dist/package.json  only fabric-contract-api and fabric-shim, which the peer's Node runtime installs
// Then loads dist/ the way a peer does (fabric-shim's bootstrap) and checks the transaction list.
import { build } from 'esbuild';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const dist = join(here, 'dist');
const require = createRequire(import.meta.url);
const versionOf = (name) => JSON.parse(readFileSync(require.resolve(`${name}/package.json`), 'utf8')).version;

rmSync(dist, { recursive: true, force: true });
mkdirSync(dist);

await build({
  entryPoints: [join(here, 'src/index.ts')],
  outfile: join(dist, 'index.js'),
  bundle: true,
  platform: 'node',
  format: 'cjs',
  // hyperledger/fabric-nodeenv:2.5 ships Node 22 today; targeting 18 keeps older 2.5 images working too.
  target: 'node18',
  external: ['fabric-contract-api', 'fabric-shim'],
  legalComments: 'none',
  logLevel: 'warning',
});

const pkg = {
  name: 'corridor',
  version: JSON.parse(readFileSync(join(here, 'package.json'), 'utf8')).version,
  description: 'CorridorOS chaincode: InvoiceRegistry, TokenizedDeposit, PvPSettlement, ComplianceAttestation, AuditAnchor',
  main: 'index.js',
  engines: { node: '>=18' },
  scripts: {
    // The peer builds and launches the chaincode container.
    start: 'fabric-chaincode-node start',
    // Chaincode as a service: the chaincode runs as its own server and the peer connects to it.
    'start:server': 'fabric-chaincode-node server --chaincode-address=$CHAINCODE_SERVER_ADDRESS --chaincode-id=$CHAINCODE_ID',
  },
  dependencies: { 'fabric-contract-api': versionOf('fabric-contract-api'), 'fabric-shim': versionOf('fabric-shim') },
  license: 'UNLICENSED',
};
writeFileSync(join(dist, 'package.json'), `${JSON.stringify(pkg, null, 2)}\n`);

// Load dist/ exactly as fabric-chaincode-node does, and build the contract metadata from it.
const shimDir = dirname(require.resolve('fabric-shim/package.json'));
const Bootstrap = require(join(shimDir, 'lib/contract-spi/bootstrap.js'));
const ChaincodeFromContract = require(join(shimDir, 'lib/contract-spi/chaincodefromcontract.js'));
const { contracts, serializers, title, version } = Bootstrap.getInfoFromContract(dist);
const cc = new ChaincodeFromContract([...contracts], serializers, {}, title, version);
const txs = Object.entries(cc.metadata.contracts)
  .filter(([name]) => name !== 'org.hyperledger.fabric')
  .flatMap(([name, c]) => c.transactions.map((t) => `${name}:${t.name}(${(t.parameters ?? []).length})`));
if (txs.length !== 21) throw new Error(`Expected 21 transactions, found ${txs.length}: ${txs.join(', ')}`);
const size = readFileSync(join(dist, 'index.js')).length;
console.log(`chaincode built: dist/index.js (${Math.round(size / 1024)} KB), ${txs.length} transactions`);
console.log(`  ${txs.join('\n  ')}`);
