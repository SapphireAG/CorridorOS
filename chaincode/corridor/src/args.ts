import { ORGS } from '@corridor/ledger';
import { z } from 'zod';

/**
 * Every argument arrives at the chaincode as a string from a client we do not control, so each one is
 * validated here before a contract sees it. The contracts then enforce the business rules.
 */

const hex64 = z.string().regex(/^[0-9a-f]{64}$/, 'must be a 64-character lowercase hex hash');
/** Pseudonymous holder or subject id (subjectId in @corridor/ledger). Never a name or an IEC. */
const holder = z.string().regex(/^p_[0-9a-f]{24}$/, 'must be a pseudonymous holder id (p_ + 24 hex)');
const minor = z.string().regex(/^\d{1,30}$/, 'must be a whole number of minor units');
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'must be a date (YYYY-MM-DD)');
const id = z.string().regex(/^[A-Za-z0-9_.:-]{1,128}$/, 'must be 1-128 letters, digits or _.:-');
const org = z.enum(ORGS);

export const A = {
  invoiceHash: hex64,
  hash: hex64,
  workflowRef: id,
  workflowId: id,
  settlementId: id,
  holder,
  subject: holder,
  token: z.enum(['tSGD', 'tINR']),
  org,
  status: z.enum(['SETTLING', 'SETTLED', 'REALISED']),
  amountMinor: minor,
  date,
  scope: z.string().regex(/^[a-z0-9-]{1,64}$/, 'must be a short lowercase scope such as exporter-kyb'),
  expiresAt: z.string().datetime({ offset: true }),
  seq: z
    .string()
    .regex(/^\d{1,9}$/, 'must be a non-negative integer')
    .transform(Number),
};

export const networkConfigJson = z
  .object({
    members: z
      .array(
        z
          .object({
            msp: org,
            bic: z.string().regex(/^[A-Z0-9]{8}([A-Z0-9]{3})?$/).nullable(),
            role: z.enum(['ad_bank', 'buyer_bank', 'fx_provider', 'auditor']),
          })
          .strict(),
      )
      .min(1),
    pvpLimitTsgdMinor: minor,
    fxHolder: holder,
  })
  .strict();

/** Private PvP terms. `.strict()` rejects extra fields, so nothing unexpected reaches the collection. */
export const pvpTermsJson = z
  .object({
    invoiceHash: hex64,
    payerBank: org,
    payeeBank: org,
    payerHolder: holder,
    payeeHolder: holder,
    buyerSubject: holder,
    exporterSubject: holder,
    tsgdMinor: minor,
    tinrMinor: minor,
    rate: z.string().regex(/^\d{1,6}(\.\d{1,12})?$/, 'must be a decimal rate'),
  })
  .strict();
