import { z } from 'zod';
import { CURRENCIES } from '../money/types';

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'expected YYYY-MM-DD');
/** Minor units arrive as digit strings (JSON has no bigint) and become bigint. */
const minorUnits = z
  .union([z.string().regex(/^\d+$/, 'minor units must be a non-negative integer string'), z.bigint()])
  .transform((v) => BigInt(v));

export const ExporterSchema = z.object({
  name: z.string().min(1),
  /** Format checks happen in the compliance engine so failures are explained, not rejected at parse. */
  iec: z.string(),
  gstin: z.string(),
  pan: z.string(),
  bankBic: z.string(),
  accountRef: z.string(),
});

export const BuyerSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  country: z.string().length(2),
  bankBic: z.string(),
});

export const LineItemSchema = z.object({
  description: z.string().min(1),
  hsCode: z.string().regex(/^\d{6,8}$/, 'HS code must be 6 to 8 digits'),
  quantity: z.number().int().positive(),
  unitPriceMinor: minorUnits,
});

export const InvoiceSchema = z
  .object({
    invoiceNumber: z.string().min(1),
    issueDate: isoDate,
    shipmentDate: isoDate,
    dueDate: isoDate,
    currency: z.enum(CURRENCIES).exclude(['INR']),
    amountMinor: minorUnits,
    exporter: ExporterSchema,
    buyer: BuyerSchema,
    lineItems: z.array(LineItemSchema).min(1),
  })
  .superRefine((inv, ctx) => {
    const total = inv.lineItems.reduce((acc, li) => acc + li.unitPriceMinor * BigInt(li.quantity), 0n);
    if (total !== inv.amountMinor) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['amountMinor'],
        message: `line items total ${total} does not equal invoice amount ${inv.amountMinor}`,
      });
    }
  });

export type Invoice = z.infer<typeof InvoiceSchema>;
export type InvoiceInput = z.input<typeof InvoiceSchema>;
