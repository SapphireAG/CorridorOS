import { evaluateCompliance, money, type ComplianceRefData, type Invoice } from '@corridor/core';
import type { MarketData, RouteContext, TokenNetworkState } from './adapter';

export const TEST_MARKET: MarketData = { asOf: '2026-11-20', midInr: { SGD: '64.85', USD: '84.10' }, source: 'illustrative' };

export const TEST_NETWORK: TokenNetworkState = {
  status: 'up',
  memberBics: ['ADBKINBBXXX', 'BYBKSGSGXXX'],
  allowListedHolders: ['ABCPK1234F', 'BUY-SG-001'],
  tokens: ['tSGD', 'tINR'],
  pvpLimit: money('SGD', 25_000_000n),
  fxProviderInrLiquidity: money('INR', 50_000_000_00n),
};

export function testContext(
  invoice: Invoice,
  ref: ComplianceRefData,
  nowIso: string,
  overrides: Partial<RouteContext> = {},
): RouteContext {
  return {
    invoiceId: `inv_${invoice.invoiceNumber}`,
    invoice,
    now: new Date(nowIso),
    market: TEST_MARKET,
    compliance: evaluateCompliance(invoice, ref, nowIso.slice(0, 10)),
    tokenNetwork: TEST_NETWORK,
    ...overrides,
  };
}
