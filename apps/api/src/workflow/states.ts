/**
 * Workflow states (CLAUDE.md): one event per state change, and the state is always derived from the log.
 *
 *   INVOICE_RECEIVED -> COMPLIANCE_PASSED | COMPLIANCE_FAILED -> QUOTED -> ROUTE_SELECTED -> SETTLING
 *     -> SETTLED | FALLBACK_REQUOTE -> PAID_OUT -> RECONCILED -> AUDITED
 *
 * Three terminal detours are added so every workflow still ends AUDITED (anchored): a duplicate rejected by
 * the shared InvoiceRegistry, a compliance failure, and settlement failing on every route.
 */
export const STATES = [
  'BUYER_AUTHORIZED',
  'INVOICE_RECEIVED',
  'DUPLICATE_REJECTED',
  'COMPLIANCE_PASSED',
  'COMPLIANCE_FAILED',
  'QUOTED',
  'ROUTE_SELECTED',
  'SETTLING',
  'SETTLED',
  'FALLBACK_REQUOTE',
  'SETTLEMENT_FAILED',
  'PAID_OUT',
  'RECONCILED',
  'AUDITED',
] as const;
export type WorkflowState = (typeof STATES)[number];

export const TRANSITIONS: Record<WorkflowState | 'START', readonly WorkflowState[]> = {
  START: ['INVOICE_RECEIVED', 'BUYER_AUTHORIZED'],
  BUYER_AUTHORIZED: ['INVOICE_RECEIVED'],
  INVOICE_RECEIVED: ['COMPLIANCE_PASSED', 'COMPLIANCE_FAILED', 'DUPLICATE_REJECTED'],
  DUPLICATE_REJECTED: ['AUDITED'],
  COMPLIANCE_FAILED: ['AUDITED'],
  COMPLIANCE_PASSED: ['QUOTED'],
  QUOTED: ['ROUTE_SELECTED', 'SETTLEMENT_FAILED'],
  ROUTE_SELECTED: ['SETTLING'],
  SETTLING: ['SETTLED', 'FALLBACK_REQUOTE', 'SETTLEMENT_FAILED'],
  FALLBACK_REQUOTE: ['ROUTE_SELECTED', 'SETTLEMENT_FAILED'],
  SETTLED: ['PAID_OUT'],
  PAID_OUT: ['RECONCILED'],
  RECONCILED: ['AUDITED'],
  SETTLEMENT_FAILED: ['AUDITED'],
  AUDITED: [],
};

export const isTerminal = (s: WorkflowState | 'START'): boolean => TRANSITIONS[s].length === 0;

export class IllegalTransition extends Error {
  constructor(
    readonly from: string,
    readonly to: string,
  ) {
    super(`Illegal workflow transition ${from} -> ${to}`);
  }
}

export function assertTransition(from: WorkflowState | 'START', to: string): asserts to is WorkflowState {
  if (!(TRANSITIONS[from] as readonly string[]).includes(to)) throw new IllegalTransition(from, to);
}
