import { buildApp } from './app';

const port = Number(process.env.API_PORT ?? 4000);
const app = buildApp({ defaultScenario: process.env.DEMO_SCENARIO ?? 'a-friday-evening', logger: true });

app.listen({ port, host: '127.0.0.1' }).catch((e) => {
  app.log.error(e);
  process.exit(1);
});
