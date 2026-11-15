import { fileURLToPath } from 'node:url';
import type { DemoEnvOptions } from '@corridor/scenarios';
import { buildApp } from './app';
import { PgEventStore } from './workflow/pg-store';

const port = Number(process.env.API_PORT ?? 4000);
const url = process.env.DATABASE_URL;
const ledgerKind = process.env.LEDGER ?? 'fake';

// Postgres when DATABASE_URL is set (docker compose up -d postgres); otherwise events stay in memory.
const events = url ? await PgEventStore.connect(url) : undefined;

// LEDGER=drunix: the local DRUNIX network from `pnpm network:up`. One Gateway connection per org, kept
// for the life of the process and reused when the demo is reset.
let ledger: DemoEnvOptions['ledger'];
let namespace: (() => string) | undefined;
if (ledgerKind === 'drunix') {
  const { FabricLedger, localNetwork } = await import('@corridor/ledger/fabric');
  const networkDir = process.env.NETWORK_DIR ?? fileURLToPath(new URL('../../../network', import.meta.url));
  let shared: Awaited<ReturnType<typeof FabricLedger.connect>> | undefined;
  ledger = async (o) => {
    shared ??= await FabricLedger.connect({ ...o, orgs: localNetwork(networkDir) });
    shared.configure(o);
    return shared;
  };
  // The network keeps its state across demo resets, so each session writes under its own namespace.
  namespace = () => `s${Date.now().toString(36)}`;
} else if (ledgerKind !== 'fake') {
  throw new Error(`LEDGER must be fake or drunix, got ${ledgerKind}`);
}

const app = await buildApp({
  defaultScenario: process.env.DEMO_SCENARIO ?? 'a-friday-evening',
  logger: true,
  events,
  paceMs: Number(process.env.WORKFLOW_PACE_MS ?? 900),
  ledger,
  namespace,
});
if (events) await events.reset(); // a new session starts with an empty event log (and, on drunix, a new namespace)

app.listen({ port, host: '127.0.0.1' }).catch((e) => {
  app.log.error(e);
  process.exit(1);
});
