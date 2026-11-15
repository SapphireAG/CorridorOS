import { buildApp } from './app';
import { PgEventStore } from './workflow/pg-store';

const port = Number(process.env.API_PORT ?? 4000);
const url = process.env.DATABASE_URL;

// Postgres when DATABASE_URL is set (docker compose up -d postgres); otherwise events stay in memory.
const events = url ? await PgEventStore.connect(url) : undefined;
const app = await buildApp({
  defaultScenario: process.env.DEMO_SCENARIO ?? 'a-friday-evening',
  logger: true,
  events,
  paceMs: Number(process.env.WORKFLOW_PACE_MS ?? 900),
});
if (events) await events.reset(); // the in-memory ledger restarts empty, so the event log must too

app.listen({ port, host: '127.0.0.1' }).catch((e) => {
  app.log.error(e);
  process.exit(1);
});
