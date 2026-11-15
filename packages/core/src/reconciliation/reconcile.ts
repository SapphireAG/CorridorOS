import { convert } from '../money/convert';
import { formatMoney } from '../money/format';
import { add, compare, money, sub, sum, type Money } from '../money/types';
import type { FeeLine } from '../quote/types';

/** One INR credit seen on the exporter's account (a camt.054-style notification). */
export interface Credit {
  amount: Money;
  /** End-to-end reference carried with the payment (invoice number or UETR). */
  reference: string;
  receivedAt: string;
}

export interface ReconInput {
  /** The reference the exporter's credits should carry. */
  expectedReference: string;
  /** Net INR the chosen quote promised. */
  expected: Money;
  /** Deductions the quote advertised (already inside `expected`). */
  quotedDeductions: readonly FeeLine[];
  /** Deductions reported in the payment's charges information. May include ones nobody advertised. */
  reportedDeductions: readonly FeeLine[];
  /** Applied rate, to express a foreign-currency deduction in INR. */
  appliedRate: string;
  credits: readonly Credit[];
  /** Differences up to this amount are treated as rounding. Default Rs 1. */
  tolerance?: Money;
}

export type ReconStatus = 'matched' | 'short_payment' | 'overpayment' | 'missing_credit';

export interface ReconBreak {
  type: 'SHORT_PAYMENT' | 'OVERPAYMENT' | 'MISSING_CREDIT' | 'WRONG_REFERENCE' | 'UNADVERTISED_DEDUCTION';
  detail: string;
  /** The bank or intermediary responsible, when known. */
  party?: string;
  amount?: Money;
}

export interface ReconResult {
  status: ReconStatus;
  expected: Money;
  /** Sum of credits carrying the right reference. */
  received: Money;
  /** received - expected. Negative means short. */
  difference: Money;
  /** Credits counted toward this invoice. More than one means it was paid in parts. */
  matchedCredits: Credit[];
  /** Credits with another reference: held in suspense, not counted. */
  suspenseCredits: Credit[];
  unadvertisedDeductions: FeeLine[];
  breaks: ReconBreak[];
  explanation: string[];
}

const sameFee = (a: FeeLine, b: FeeLine) =>
  a.label === b.label && a.party === b.party && a.amount.currency === b.amount.currency && a.amount.minor === b.amount.minor;

const inInr = (m: Money, rate: string): Money => (m.currency === 'INR' ? m : convert(m, rate, 'INR'));

/** Match the INR credits for one invoice against what its quote promised. Pure and deterministic. */
export function reconcile(input: ReconInput): ReconResult {
  const tolerance = input.tolerance ?? money('INR', 100n);
  const matchedCredits = input.credits.filter((c) => c.reference === input.expectedReference);
  const suspenseCredits = input.credits.filter((c) => c.reference !== input.expectedReference);
  const received = sum('INR', matchedCredits.map((c) => c.amount));
  const difference = sub(received, input.expected);
  const fmt = (m: Money) => formatMoney(m);

  const unadvertised = input.reportedDeductions.filter((r) => !input.quotedDeductions.some((q) => sameFee(q, r)));
  const breaks: ReconBreak[] = [];
  const explanation: string[] = [];

  for (const c of suspenseCredits) {
    breaks.push({
      type: 'WRONG_REFERENCE',
      amount: c.amount,
      detail: `A credit of ${fmt(c.amount)} carries reference "${c.reference}", not "${input.expectedReference}". It is held in suspense.`,
    });
  }
  for (const d of unadvertised) {
    breaks.push({
      type: 'UNADVERTISED_DEDUCTION',
      party: d.party,
      amount: d.amount,
      detail: `${d.party} deducted ${fmt(d.amount)} (about ${fmt(inInr(d.amount, input.appliedRate))}), which the quote did not show.`,
    });
  }

  let status: ReconStatus;
  if (matchedCredits.length === 0) {
    status = 'missing_credit';
    breaks.unshift({ type: 'MISSING_CREDIT', amount: input.expected, detail: `No credit with reference "${input.expectedReference}" has arrived.` });
    explanation.push(`Expected ${fmt(input.expected)}; nothing has been received yet.`);
  } else {
    const abs = difference.minor < 0n ? money('INR', -difference.minor) : difference;
    const withinTolerance = compare(abs, tolerance) <= 0;
    status = withinTolerance ? 'matched' : difference.minor < 0n ? 'short_payment' : 'overpayment';

    if (status === 'matched') {
      explanation.push(`Received ${fmt(received)} against ${fmt(input.expected)} expected: matched.`);
    } else if (status === 'short_payment') {
      const parties = [...new Set(unadvertised.map((d) => d.party))];
      breaks.unshift({
        type: 'SHORT_PAYMENT',
        amount: abs,
        party: parties.length === 1 ? parties[0] : undefined,
        detail: `Received ${fmt(received)}, ${fmt(abs)} less than the ${fmt(input.expected)} quoted.`,
      });
      explanation.push(`Short payment: ${fmt(abs)} less than quoted.`);
      if (parties.length > 0) {
        const total = sum('INR', unadvertised.map((d) => inInr(d.amount, input.appliedRate)));
        explanation.push(`The payment's charges information shows ${parties.join(' and ')} took a deduction the quote did not show (about ${fmt(total)}).`);
      } else {
        explanation.push('No bank reported a deduction. Raise an investigation with the sending bank (camt.027-style claim).');
      }
    } else {
      breaks.unshift({ type: 'OVERPAYMENT', amount: abs, detail: `Received ${fmt(abs)} more than the ${fmt(input.expected)} quoted.` });
      explanation.push(`Overpayment: ${fmt(abs)} more than quoted. Confirm with the buyer before using it.`);
    }
    if (matchedCredits.length > 1) {
      explanation.push(`Paid in ${matchedCredits.length} parts, totalling ${fmt(received)}.`);
    }
  }
  if (suspenseCredits.length > 0) {
    const held = suspenseCredits.reduce((acc, c) => add(acc, c.amount), money('INR', 0n));
    explanation.push(`${fmt(held)} with another reference is held in suspense.`);
  }

  return {
    status,
    expected: input.expected,
    received,
    difference,
    matchedCredits,
    suspenseCredits,
    unadvertisedDeductions: unadvertised,
    breaks,
    explanation,
  };
}
