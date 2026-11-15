import type { Clock, Invoice } from '@corridor/core';
import { getScenario, scenarioInvoiceId, SCENARIOS, type Scenario } from '@corridor/scenarios';

export interface StoredInvoice {
  id: string;
  scenarioId: string | null;
  invoice: Invoice;
  /** The demo instant this invoice was received; it is quoted as of this instant. */
  asOf: string;
}

/**
 * The invoices known to the demo. What happens to each invoice is recorded in the workflow event store;
 * this only holds the documents. The clock is the demo clock shared with the ledger.
 */
export function createStore(defaultScenarioId: string, clock: Clock & { set(iso: string): void }) {
  const start = getScenario(defaultScenarioId) ?? SCENARIOS[0]!;
  const invoices = new Map<string, StoredInvoice>();
  let activeScenarioId = start.id;

  const fromScenario = (s: Scenario): StoredInvoice => ({
    id: scenarioInvoiceId(s),
    scenarioId: s.id,
    invoice: s.invoice,
    asOf: s.clock,
  });

  function reset() {
    invoices.clear();
    for (const s of SCENARIOS) {
      const si = fromScenario(s);
      invoices.set(si.id, si);
    }
    clock.set(start.clock);
    activeScenarioId = start.id;
  }
  reset();

  return {
    clock,
    reset,
    get activeScenarioId() {
      return activeScenarioId;
    },
    /** Uploaded invoices first (newest first), then the seeded scenarios a to f. */
    list: () =>
      [...invoices.values()].sort((a, b) => {
        if (!a.scenarioId !== !b.scenarioId) return a.scenarioId ? 1 : -1;
        if (!a.scenarioId) return a.asOf < b.asOf ? 1 : -1;
        return a.id < b.id ? -1 : 1;
      }),
    get: (id: string) => invoices.get(id),
    /** Load (or reload) a scenario: its invoice is reset and the demo clock jumps to its instant. */
    loadScenario(id: string): StoredInvoice | undefined {
      const s = getScenario(id);
      if (!s) return undefined;
      const si = fromScenario(s);
      invoices.set(si.id, si);
      clock.set(s.clock);
      activeScenarioId = s.id;
      return si;
    },
    addInvoice(invoice: Invoice): StoredInvoice {
      const now = clock.now().toISOString();
      const n = [...invoices.values()].filter((i) => i.scenarioId === null).length + 1;
      const si: StoredInvoice = { id: `inv_u${n}_${invoice.invoiceNumber.replace(/[^A-Za-z0-9]/g, '').toLowerCase()}`, scenarioId: null, invoice, asOf: now };
      invoices.set(si.id, si);
      return si;
    },
  };
}

export type Store = ReturnType<typeof createStore>;
