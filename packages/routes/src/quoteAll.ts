import type { RouteCandidate } from '@corridor/core';
import type { RouteAdapter, RouteContext } from './adapter';

/**
 * Compliance gate first, then eligibility, then quote. A route blocked by compliance is never
 * quoted or scored; an ineligible route is returned with its reasons so the UI can grey it out.
 */
export async function quoteAll(adapters: RouteAdapter[], ctx: RouteContext): Promise<RouteCandidate[]> {
  const out: RouteCandidate[] = [];
  const invoiceFailures = ctx.compliance.checks
    .filter((c) => c.scope === 'invoice' && c.status === 'fail')
    .map((c) => `${c.label}: ${c.detail}`);

  for (const a of adapters) {
    const base = { routeId: a.id, routeLabel: a.label };
    const blocked = !ctx.compliance.passed ? invoiceFailures : ctx.compliance.blockedRoutes[a.id];
    if (blocked?.length) {
      out.push({ ...base, eligible: false, blockedByCompliance: true, reasons: blocked });
      continue;
    }
    const e = await a.eligibility(ctx);
    if (!e.eligible) {
      out.push({ ...base, eligible: false, blockedByCompliance: false, reasons: e.reasons });
      continue;
    }
    out.push({ ...base, eligible: true, blockedByCompliance: false, reasons: e.reasons, quote: await a.quote(ctx) });
  }
  return out;
}
