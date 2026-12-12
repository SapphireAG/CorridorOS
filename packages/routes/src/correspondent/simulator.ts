import {
  addMinutes,
  convert,
  costBps,
  formatDate,
  formatMoney,
  formatZoned,
  money,
  nextWindow,
  rateWithSpread,
  sameTimeNextBusinessDay,
  sub,
  sum,
  TZ_LABEL,
  type BusinessCalendar,
  type FeeLine,
  type Money,
  type Quote,
  type QuoteStep,
  type WindowDelay,
} from '@corridor/core';
import type { PayoutResult, RouteAdapter, RouteContext, SettlementResult } from '../adapter';
import { IN, SG, US } from '../calendars';
import { deterministicId } from '../ids';

export interface Hop {
  party: string;
  role: 'sender' | 'intermediary' | 'beneficiary';
  calendar: BusinessCalendar;
  opens: string;
  cutoff: string;
  processingMinutes: number;
  /** Advertised deduction from the principal, in the send currency (SHA charging). */
  deduction?: Money;
  /** Unadvertised deduction that may happen, worst case, in the send currency. */
  uncertainDeductionMax?: Money;
}

export interface CorridorConfig {
  hops: Hop[];
  /** AD bank card-rate spread vs mid, bps. */
  fxSpreadBps: string;
  /** AD bank inward-remittance fee charged to the exporter. */
  beneficiaryFee: Money;
  quoteValidityMinutes: number;
}

/** ILLUSTRATIVE seed data: fees, spreads, cut-offs and processing times are made up for the prototype. */
export const CORRESPONDENT_CORRIDORS: Record<'SGD' | 'USD', CorridorConfig> = {
  SGD: {
    hops: [
      { party: "Buyer's bank (SG)", role: 'sender', calendar: SG, opens: '09:00', cutoff: '15:00', processingMinutes: 60 },
      {
        party: 'SGD correspondent (SG)',
        role: 'intermediary',
        calendar: SG,
        opens: '09:00',
        cutoff: '16:30',
        processingMinutes: 120,
        deduction: money('SGD', 1_000n),
      },
      { party: 'ADBankIN inward desk', role: 'beneficiary', calendar: IN, opens: '10:00', cutoff: '16:00', processingMinutes: 180 },
    ],
    fxSpreadBps: '75',
    beneficiaryFee: money('INR', 50_000n),
    quoteValidityMinutes: 15,
  },
  USD: {
    hops: [
      { party: "Buyer's bank (SG)", role: 'sender', calendar: SG, opens: '09:00', cutoff: '15:00', processingMinutes: 60 },
      {
        party: 'USD correspondent (New York)',
        role: 'intermediary',
        calendar: US,
        opens: '09:00',
        cutoff: '17:00',
        processingMinutes: 120,
        deduction: money('USD', 1_500n),
        uncertainDeductionMax: money('USD', 2_500n),
      },
      { party: 'ADBankIN inward desk', role: 'beneficiary', calendar: IN, opens: '10:00', cutoff: '16:00', processingMinutes: 180 },
    ],
    fxSpreadBps: '100',
    beneficiaryFee: money('INR', 50_000n),
    quoteValidityMinutes: 15,
  },
};

const STEP_LABEL: Record<Hop['role'], string> = {
  sender: 'Payment instruction released (pacs.008)',
  intermediary: 'Correspondent credits nostro and forwards',
  beneficiary: 'INR credited to exporter account',
};

const WEEKDAY = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const weekdayOf = (date: string) => WEEKDAY[new Date(`${date}T00:00:00Z`).getUTCDay()];

function delayNotes(hop: Hop, delays: WindowDelay[], start: Date): string[] {
  const notes: string[] = [];
  const tz = TZ_LABEL[hop.calendar.tz];
  const cut = delays.find((d) => d.kind === 'cutoff');
  const next = formatZoned(start, hop.calendar.tz);
  if (cut) notes.push(`Correspondent missed the ${weekdayOf(cut.date)} ${cut.cutoff} ${tz} cut-off at ${hop.party}; it is next processed ${next}.`);
  else if (delays.length) notes.push(`Correspondent waits at ${hop.party}, which is closed until ${next}.`);
  for (const d of delays) {
    if (d.kind === 'closed' && d.reason !== 'Saturday' && d.reason !== 'Sunday') {
      notes.push(`${hop.party} is closed on ${formatDate(d.date)} for ${d.reason}.`);
    }
  }
  return notes;
}

export interface CorrespondentOptions {
  corridors?: Record<'SGD' | 'USD', CorridorConfig>;
  /** Fault injection for scenarios: an extra deduction an intermediary takes at settlement. */
  faults?: { extraDeduction?: (ctx: RouteContext) => Money | undefined };
}

export function createCorrespondentAdapter(opts: CorrespondentOptions = {}): RouteAdapter {
  const corridors = opts.corridors ?? CORRESPONDENT_CORRIDORS;
  const label = 'Correspondent banking';

  return {
    id: 'correspondent',
    label,

    async eligibility(ctx) {
      const c = corridors[ctx.invoice.currency];
      return c ? { eligible: true, reasons: [] } : { eligible: false, reasons: [`no correspondent corridor for ${ctx.invoice.currency}`] };
    },

    async quote(ctx): Promise<Quote> {
      const inv = ctx.invoice;
      const c = corridors[inv.currency];
      const send = money(inv.currency, inv.amountMinor);
      const mid = ctx.market.midInr[inv.currency];

      // Time: walk the hops through cut-offs, weekends and holidays.
      let t = ctx.now;
      const steps: QuoteStep[] = [];
      const notes: string[] = [];
      for (const hop of c.hops) {
        const w = nextWindow(hop.calendar, t, hop.opens, hop.cutoff);
        notes.push(...delayNotes(hop, w.delays, w.start));
        t = addMinutes(w.start, hop.processingMinutes);
        steps.push({ label: STEP_LABEL[hop.role], party: hop.party, at: t.toISOString(), tz: hop.calendar.tz });
      }
      const etaAt = t;
      const latestEtaAt = sameTimeNextBusinessDay(IN, etaAt);

      // Money: deductions come off the principal, then the AD bank converts at its card rate.
      const deductions = c.hops.filter((h) => h.deduction).map((h) => ({ hop: h, amount: h.deduction! }));
      const convertible = sub(send, sum(inv.currency, deductions.map((d) => d.amount)));
      const appliedRate = rateWithSpread(mid, c.fxSpreadBps);
      const inrBeforeFee = convert(convertible, appliedRate, 'INR');
      const netInr = sub(inrBeforeFee, c.beneficiaryFee);
      const grossInrAtMid = convert(send, mid, 'INR');

      const fees: FeeLine[] = [
        ...deductions.map(
          (d): FeeLine => ({ label: 'Intermediary deduction', party: d.hop.party, kind: 'deduction', amount: d.amount, simulated: true }),
        ),
        {
          label: `FX spread (${c.fxSpreadBps} bps vs mid)`,
          party: 'ADBankIN',
          kind: 'fx_spread',
          amount: sub(convert(convertible, mid, 'INR'), inrBeforeFee),
          simulated: true,
        },
        { label: 'Inward remittance fee', party: 'ADBankIN', kind: 'fee', amount: c.beneficiaryFee, simulated: true },
      ];

      const uncertain = c.hops.filter((h) => h.uncertainDeductionMax);
      const worstCaseNetInr = uncertain.length
        ? sub(netInr, convert(sum(inv.currency, uncertain.map((h) => h.uncertainDeductionMax!)), appliedRate, 'INR'))
        : netInr;
      for (const h of uncertain) {
        notes.push(
          `Correspondent: ${h.party} or a further intermediary may deduct up to ${formatMoney(h.uncertainDeductionMax!)} unadvertised, ` +
            `so the worst case is ${formatMoney(sub(netInr, worstCaseNetInr), { trimZeroMinor: true })} lower.`,
        );
      }

      return {
        quoteId: deterministicId('q', ['correspondent', ctx.invoiceId, ctx.now.toISOString()]),
        routeId: 'correspondent',
        routeLabel: label,
        invoiceId: ctx.invoiceId,
        createdAt: ctx.now.toISOString(),
        expiresAt: addMinutes(ctx.now, c.quoteValidityMinutes).toISOString(),
        send,
        payerDebit: send,
        midRate: mid,
        appliedRate,
        spreadBps: c.fxSpreadBps,
        fees,
        grossInrAtMid,
        netInr,
        worstCaseNetInr,
        allInCostBps: costBps(sub(grossInrAtMid, netInr), grossInrAtMid),
        etaAt: etaAt.toISOString(),
        latestEtaAt: latestEtaAt.toISOString(),
        steps,
        notes,
        simulated: true,
      };
    },

    async settle(quote, ctx): Promise<SettlementResult> {
      if (ctx.now.getTime() > Date.parse(quote.expiresAt)) {
        return { ok: false, code: 'QUOTE_EXPIRED', message: `Quote ${quote.quoteId} expired at ${quote.expiresAt}` };
      }
      const extra = opts.faults?.extraDeduction?.(ctx);
      const deductions = quote.fees.filter((f) => f.kind === 'deduction');
      let received = quote.netInr;
      if (extra) {
        received = sub(received, convert(extra, quote.appliedRate, 'INR'));
        // Reported in the payment's charges information (pacs.008 ChrgsInf) by the intermediary that took it.
        const by = corridors[ctx.invoice.currency].hops.find((h) => h.role === 'intermediary')?.party ?? 'An intermediary bank';
        deductions.push({ label: 'Unadvertised deduction', party: by, kind: 'deduction', amount: extra, simulated: true });
      }
      return {
        ok: true,
        value: {
          routeId: 'correspondent',
          quoteId: quote.quoteId,
          settledAt: quote.etaAt,
          payoutAt: quote.etaAt,
          receivedInr: received,
          deductions,
          reference: deterministicId('uetr', [quote.quoteId]),
        },
      };
    },

    async payout(settlement, ctx): Promise<PayoutResult> {
      // The beneficiary bank credits the exporter on the last hop; the invoice number travels as remittance info.
      return { ok: true, value: { paidAt: settlement.payoutAt, credit: settlement.receivedInr, reference: ctx.invoice.invoiceNumber } };
    },
  };
}
