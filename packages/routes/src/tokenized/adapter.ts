import {
  addMinutes,
  convert,
  costBps,
  formatMoney,
  formatZoned,
  fromZoned,
  money,
  nextWindow,
  rateWithSpread,
  sub,
  toMinutes,
  toZoned,
  type BusinessCalendar,
  type FeeLine,
  type Money,
  type Quote,
  type Result,
} from '@corridor/core';
import type { Eligibility, PayoutResult, RouteAdapter, RouteContext, SettlementResult } from '../adapter';
import { IN } from '../calendars';
import { deterministicId } from '../ids';

export interface TokenizedConfig {
  /** FX provider spread vs mid, bps. */
  fxSpreadBps: string;
  /** Per-settlement network + liquidity fee, in SGD. */
  fixedFee: Money;
  /** Lock, endorse and commit on the permissioned ledger. */
  pvpFinalityMinutes: number;
  /** ADBankIN redeems tINR into the exporter's account only in these windows. Never "instant". */
  payout: { calendar: BusinessCalendar; opens: string; closes: string; slotMinutes: number };
  quoteValiditySeconds: number;
}

/** ILLUSTRATIVE seed data. */
export const TOKENIZED_CONFIG: TokenizedConfig = {
  fxSpreadBps: '30',
  fixedFee: money('SGD', 2_500n),
  pvpFinalityMinutes: 5,
  payout: { calendar: IN, opens: '09:30', closes: '17:30', slotMinutes: 30 },
  quoteValiditySeconds: 60,
};

/** The slice of the ledger the tokenized route needs. Implemented by packages/ledger (fake or DRUNIX). */
export interface PvpPort {
  settlePvp(req: {
    settlementId: string;
    invoiceHash: string;
    payerBank: string;
    payeeBank: string;
    /** Raw ids; the ledger client turns them into pseudonymous holder ids. */
    buyerId: string;
    exporterId: string;
    tsgdMinor: bigint;
    tinrMinor: bigint;
    rate: string;
    /** The settlement cannot execute after the quote expires. */
    expiresAt: string;
  }): Promise<Result<{ txId: string; finalAt: string }, 'FAILED_BEFORE_FINALITY' | 'LEDGER_UNAVAILABLE'>>;
  /** ADBankIN redeems the exporter's tINR (burn) when it credits their INR account. */
  redeem(exporterId: string, tinrMinor: bigint): Promise<Result<unknown>>;
}

export interface TokenizedOptions {
  config?: TokenizedConfig;
  ledger?: PvpPort;
  invoiceHash?: (ctx: RouteContext) => string;
}

/** Next payout slot at or after `at`: inside the window, on a slot boundary. */
function payoutSlot(cfg: TokenizedConfig['payout'], at: Date): Date {
  const w = nextWindow(cfg.calendar, at, cfg.opens, cfg.closes);
  const z = toZoned(w.start, cfg.calendar.tz);
  const open = toMinutes(cfg.opens);
  const into = z.minutesOfDay - open;
  const slotted = open + Math.ceil(into / cfg.slotMinutes) * cfg.slotMinutes;
  if (slotted > toMinutes(cfg.closes)) return payoutSlot(cfg, addMinutes(fromZoned(z.date, cfg.closes, cfg.calendar.tz), 1));
  const hh = String(Math.floor(slotted / 60)).padStart(2, '0');
  const mm = String(slotted % 60).padStart(2, '0');
  return fromZoned(z.date, `${hh}:${mm}`, cfg.calendar.tz);
}

function amounts(ctx: RouteContext, cfg: TokenizedConfig) {
  const send = money(ctx.invoice.currency, ctx.invoice.amountMinor);
  const mid = ctx.market.midInr[ctx.invoice.currency];
  const appliedRate = rateWithSpread(mid, cfg.fxSpreadBps);
  const convertible = sub(send, cfg.fixedFee);
  const netInr = convert(convertible, appliedRate, 'INR');
  return { send, mid, appliedRate, convertible, netInr };
}

export function createTokenizedAdapter(opts: TokenizedOptions = {}): RouteAdapter {
  const cfg = opts.config ?? TOKENIZED_CONFIG;
  const label = 'Tokenized deposits (PvP)';

  return {
    id: 'tokenized',
    label,

    async eligibility(ctx): Promise<Eligibility> {
      const inv = ctx.invoice;
      const n = ctx.tokenNetwork;
      const reasons: string[] = [];
      if (inv.currency !== 'SGD') {
        reasons.push(`there is no tokenized ${inv.currency} deposit on the network (only tSGD and tINR are issued)`);
      }
      if (n.status === 'down') reasons.push('the tokenized network is down');
      if (!n.memberBics.includes(inv.buyer.bankBic)) reasons.push(`the buyer's bank ${inv.buyer.bankBic} is not a network member`);
      if (!n.memberBics.includes(inv.exporter.bankBic)) reasons.push(`the exporter's bank ${inv.exporter.bankBic} is not a network member`);
      if (!n.allowListedHolders.includes(inv.exporter.iec)) reasons.push('the exporter is not an allow-listed tINR holder');
      if (!n.allowListedHolders.includes(inv.buyer.id)) reasons.push('the buyer is not an allow-listed tSGD holder');
      if (inv.currency === 'SGD') {
        if (inv.amountMinor > n.pvpLimit.minor) {
          reasons.push(`${formatMoney(money('SGD', inv.amountMinor))} is above the per-transaction PvP limit of ${formatMoney(n.pvpLimit)}`);
        }
        const { netInr } = amounts(ctx, cfg);
        if (n.fxProviderInrLiquidity.minor < netInr.minor) {
          reasons.push(
            `the FX provider has ${formatMoney(n.fxProviderInrLiquidity, { trimZeroMinor: true })} of tINR liquidity, ` +
              `below the ${formatMoney(netInr, { trimZeroMinor: true })} needed`,
          );
        }
      }
      return { eligible: reasons.length === 0, reasons };
    },

    async quote(ctx): Promise<Quote> {
      const { send, mid, appliedRate, convertible, netInr } = amounts(ctx, cfg);
      const grossInrAtMid = convert(send, mid, 'INR');
      const finalAt = addMinutes(ctx.now, cfg.pvpFinalityMinutes);
      const etaAt = payoutSlot(cfg.payout, finalAt);
      const latestEtaAt = payoutSlot(cfg.payout, addMinutes(etaAt, 1));
      const tz = cfg.payout.calendar.tz;

      const fees: FeeLine[] = [
        { label: 'Network and liquidity fee', party: 'FXProvider', kind: 'fee', amount: cfg.fixedFee, simulated: true },
        {
          label: `FX spread (${cfg.fxSpreadBps} bps vs mid)`,
          party: 'FXProvider',
          kind: 'fx_spread',
          amount: sub(convert(convertible, mid, 'INR'), netInr),
          simulated: true,
        },
      ];

      const notes: string[] = [];
      if (etaAt.getTime() - finalAt.getTime() > cfg.payout.slotMinutes * 60_000) {
        notes.push(
          `Tokenized settles on the ledger at ${formatZoned(finalAt, tz)}, but ADBankIN pays INR out in its next ` +
            `window at ${formatZoned(etaAt, tz)}.`,
        );
      }

      return {
        quoteId: deterministicId('q', ['tokenized', ctx.invoiceId, ctx.now.toISOString()]),
        routeId: 'tokenized',
        routeLabel: label,
        invoiceId: ctx.invoiceId,
        createdAt: ctx.now.toISOString(),
        expiresAt: new Date(ctx.now.getTime() + cfg.quoteValiditySeconds * 1000).toISOString(),
        send,
        midRate: mid,
        appliedRate,
        spreadBps: cfg.fxSpreadBps,
        fees,
        grossInrAtMid,
        netInr,
        worstCaseNetInr: netInr, // both legs are locked by PvP: the amount cannot shrink in flight
        allInCostBps: costBps(sub(grossInrAtMid, netInr), grossInrAtMid),
        etaAt: etaAt.toISOString(),
        latestEtaAt: latestEtaAt.toISOString(),
        steps: [
          { label: 'Rate and both legs locked', party: 'FXProvider', at: ctx.now.toISOString(), tz },
          { label: 'PvP final: tSGD to FX provider, tINR to exporter', party: 'DRUNIX ledger', at: finalAt.toISOString(), tz },
          { label: 'tINR redeemed, INR credited to exporter account', party: 'ADBankIN', at: etaAt.toISOString(), tz },
        ],
        notes,
        simulated: true,
      };
    },

    async settle(quote, ctx): Promise<SettlementResult> {
      if (ctx.now.getTime() > Date.parse(quote.expiresAt)) {
        return { ok: false, code: 'QUOTE_EXPIRED', message: `Quote ${quote.quoteId} expired at ${quote.expiresAt}` };
      }
      if (!opts.ledger) {
        return { ok: false, code: 'LEDGER_UNAVAILABLE', message: 'No ledger configured for the tokenized route' };
      }
      const { convertible } = amounts(ctx, cfg);
      const r = await opts.ledger.settlePvp({
        settlementId: deterministicId('pvp', [quote.quoteId]),
        invoiceHash: opts.invoiceHash?.(ctx) ?? ctx.invoiceId,
        payerBank: ctx.invoice.buyer.bankBic,
        payeeBank: ctx.invoice.exporter.bankBic,
        buyerId: ctx.invoice.buyer.id,
        exporterId: ctx.invoice.exporter.iec,
        tsgdMinor: convertible.minor,
        tinrMinor: quote.netInr.minor,
        rate: quote.appliedRate,
        expiresAt: quote.expiresAt,
      });
      if (!r.ok) return r;
      return {
        ok: true,
        value: {
          routeId: 'tokenized',
          quoteId: quote.quoteId,
          // Modelled finality (endorse, order, commit), as shown on the quote.
          settledAt: addMinutes(ctx.now, cfg.pvpFinalityMinutes).toISOString(),
          ledgerTxId: r.value.txId,
          payoutAt: quote.etaAt,
          receivedInr: quote.netInr,
          deductions: [],
          reference: r.value.txId,
        },
      };
    },

    async payout(settlement, ctx): Promise<PayoutResult> {
      if (!opts.ledger) return { ok: false, code: 'LEDGER_UNAVAILABLE', message: 'No ledger configured for the tokenized route' };
      const r = await opts.ledger.redeem(ctx.invoice.exporter.iec, settlement.receivedInr.minor);
      if (!r.ok) return { ok: false, code: 'PAYOUT_FAILED', message: r.message };
      return { ok: true, value: { paidAt: settlement.payoutAt, credit: settlement.receivedInr, reference: ctx.invoice.invoiceNumber } };
    },
  };
}
