#!/usr/bin/env node
// Brings the local CorridorOS network up and down. Runs on the host (macOS or Linux) with Docker only:
// every Fabric CLI step runs inside the hyperledger/fabric-tools container, so no bash 4, Go or Fabric
// binaries are needed on the host.
//
//   node network/network.mjs up        crypto, channel, chaincode package + server, deploy, smoke test
//   node network/network.mjs down      remove containers, volumes, crypto material and artefacts
//   node network/network.mjs status    containers and the committed chaincode
//   node network/network.mjs chaincode rebuild and restart the chaincode server (same package id)
/* global console, process */
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const PEERS = ['peer0.adbankin', 'peer0.buyerbanksg', 'peer0.fxprovider', 'peer0.auditor'];

function run(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { stdio: 'inherit', cwd: here, ...opts, env: { ...process.env, ...opts.env } });
  if (r.status !== 0) {
    console.error(`\nfailed: ${cmd} ${args.join(' ')}`);
    process.exit(r.status ?? 1);
  }
}
const compose = (args, env = {}) => run('docker', ['compose', '-f', 'compose.yaml', ...args], { env });
const tools = (script) => compose(['--profile', 'tools', 'run', '--rm', 'tools', 'bash', `scripts/${script}`]);
const packageId = () => readFileSync(join(here, 'channel-artifacts/package-id'), 'utf8').trim();

/** compose reads network/.env, so later `docker compose` commands get the package id too. */
function writeEnv(id) {
  writeFileSync(join(here, '.env'), `# Written by network.mjs. The installed chaincode package id.\nCHAINCODE_ID=${id}\n`);
}

function buildChaincode() {
  run('pnpm', ['--filter', '@corridor/chaincode', 'build'], { cwd: root });
}

const cmd = process.argv[2];
if (cmd === 'up') {
  tools('crypto.sh');
  console.log('\n==> starting orderer and four DRUNIX peers (amd64 images under emulation on Apple silicon)');
  compose(['up', '-d', 'orderer', ...PEERS]); // the peers bring up their KeyDB (depends_on)
  tools('channel.sh');
  buildChaincode();
  tools('package.sh');
  const id = packageId();
  writeEnv(id);
  console.log('\n==> starting the chaincode server corridor-cc');
  compose(['up', '-d', '--build', 'corridor-cc'], { CHAINCODE_ID: id });
  tools('deploy.sh');
  tools('smoke.sh');
  console.log('\nNetwork is up. Start the app against it with: LEDGER=drunix pnpm dev');
} else if (cmd === 'down') {
  compose(['--profile', 'tools', 'down', '--volumes', '--remove-orphans']);
  for (const p of ['organizations', 'channel-artifacts', '.env']) rmSync(join(here, p), { recursive: true, force: true });
  console.log('Network removed (containers, volumes, crypto material, channel artefacts).');
} else if (cmd === 'status') {
  compose(['ps']);
  if (existsSync(join(here, 'channel-artifacts/package-id'))) console.log(`chaincode package: ${packageId()}`);
} else if (cmd === 'chaincode') {
  buildChaincode();
  compose(['up', '-d', '--build', 'corridor-cc'], { CHAINCODE_ID: packageId() });
} else {
  console.log('usage: node network/network.mjs up|down|status|chaincode');
  process.exit(cmd ? 1 : 0);
}
