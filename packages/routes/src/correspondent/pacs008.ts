import type { ComplianceResult, Invoice, Quote } from '@corridor/core';
import { deterministicId } from '../ids';

/**
 * A simplified, pacs.008-shaped JSON message (ISO 20022 FI-to-FI customer credit transfer).
 * Element names follow the standard; this is not a schema-valid XML message.
 */
export function buildPacs008(inv: Invoice, quote: Quote, compliance: ComplianceResult) {
  return {
    FIToFICstmrCdtTrf: {
      GrpHdr: { MsgId: deterministicId('msg', [quote.quoteId]), CreDtTm: quote.createdAt, NbOfTxs: '1', SttlmInf: { SttlmMtd: 'INDA' } },
      CdtTrfTxInf: {
        PmtId: { InstrId: inv.invoiceNumber, EndToEndId: inv.invoiceNumber, UETR: deterministicId('uetr', [quote.quoteId]) },
        IntrBkSttlmAmt: { Ccy: quote.send.currency, value: quote.send.minor.toString() },
        ChrgBr: 'SHAR',
        Dbtr: { Nm: inv.buyer.name, PstlAdr: { Ctry: inv.buyer.country } },
        DbtrAgt: { FinInstnId: { BICFI: inv.buyer.bankBic } },
        CdtrAgt: { FinInstnId: { BICFI: inv.exporter.bankBic } },
        Cdtr: { Nm: inv.exporter.name, PstlAdr: { Ctry: 'IN' } },
        CdtrAcct: { Id: { Othr: { Id: inv.exporter.accountRef } } },
        Purp: { Prtry: compliance.purposeCode },
        RmtInf: { Ustrd: `Invoice ${inv.invoiceNumber} dated ${inv.issueDate}` },
      },
    },
  };
}
