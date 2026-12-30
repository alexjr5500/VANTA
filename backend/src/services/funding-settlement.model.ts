import { createHash } from 'node:crypto';

/** Offline intake candidate. A completed purchase or transaction hash is NOT
 * net treasury backing. Requires provider-verified incoming/outgoing records
 * AND a trusted reconciliation report. This planner does not authenticate
 * reports or contact providers. Never expose it as a client-controlled API. */
export type SettlementOrder = Readonly<{
  id:string; userId:string; recipientUserId:string|null; coins:number; amount:number; currency:string;
  provider:string; paymentMode:string|null; paymentMethod:string|null; status:string;
  providerOrderId:string|null; providerReference:string|null; confirmedAt:Date|null; refundedAt:Date|null;
}>;
export type SettlementInvoice = Readonly<{
  id:string; orderId:string; payerId:string; product:string; network:string; address:string; amountAtomic:string;
  transactionHash:string|null; verifiedAt:Date|null; settledAt:Date|null;
}>;
export type SettlementTreasury = Readonly<{
  id:string; invoiceId:string; network:string; source:string; destination:string; amountAtomic:string;
  status:string; transactionHash:string|null; verifiedAt:Date|null;
}>;
export type ReconciledSettlementReport = Readonly<{
  orderId:string; invoiceId:string; treasuryId:string; network:string;
  paymentHash:string; treasuryHash:string; treasuryDestination:string; amountAtomic:string;
  reportRef:string; reportDigest:string; currency:'USD'; status:'SETTLED';
  grossCents:number; deductionsCents:number; netCents:number; reportedAt:Date;
}>;
const supported = new Set(['usdt-bep20','usdc-base','usdt-erc20']);
const hash = (x:unknown): x is string => typeof x==='string' && /^0x[0-9a-f]{64}$/.test(x);
const address = (x:unknown): x is string => typeof x==='string' && /^0x[0-9a-f]{40}$/.test(x) && !/^0x0{40}$/.test(x);
const positive = (x:number) => Number.isSafeInteger(x) && x>0;
const whole = (x:number) => Number.isSafeInteger(x) && x>=0;
const identifier = (x:unknown):x is string => typeof x==='string' && /^[A-Za-z0-9._:-]{1,140}$/.test(x);
const date = (x:Date|null) => x instanceof Date && Number.isFinite(x.getTime());
export function planReconciledCoinSettlement(order: SettlementOrder, invoice: SettlementInvoice, treasury: SettlementTreasury,
    supportCase: {kind:string;status:string}|null, report: ReconciledSettlementReport) {
  const gross=Math.round(order.amount*100);
  if (order.provider!=='crypto' || order.paymentMode!=='live' || order.status!=='COMPLETED' ||
      order.currency!=='USD' || order.refundedAt!==null || !date(order.confirmedAt) || !positive(order.coins) ||
      !positive(gross) || Number(order.amount.toFixed(2))!==order.amount || !identifier(order.id) ||
      !identifier(order.userId) || (order.recipientUserId!==null && !identifier(order.recipientUserId))) {
    throw new Error('Only a completed live, non-refunded USD coin purchase qualifies for reconciliation');
  }
  if (!supported.has(invoice.network) || invoice.product!=='coins' || invoice.orderId!==order.id ||
      invoice.payerId!==order.userId || invoice.network!==order.paymentMethod || !identifier(invoice.id) ||
      !hash(invoice.transactionHash) || order.providerOrderId!=='live:'+invoice.transactionHash ||
      order.providerReference!==invoice.transactionHash || !address(invoice.address) ||
      !/^[1-9][0-9]{0,77}$/.test(invoice.amountAtomic) || !date(invoice.verifiedAt) || !date(invoice.settledAt) ||
      invoice.verifiedAt!.getTime()>order.confirmedAt!.getTime() || order.confirmedAt!.getTime()>invoice.settledAt!.getTime()) {
    throw new Error('Verified and fulfilled dedicated coin invoice does not match order');
  }
  if (supportCase && (supportCase.kind==='REFUND' ? supportCase.status!=='REJECTED' :
      supportCase.kind!=='RECONCILIATION' || !['RESOLVED','REJECTED'].includes(supportCase.status))) {
    throw new Error('Payment under refund or reconciliation review');
  }
  if (!identifier(treasury.id) || treasury.invoiceId!==invoice.id || treasury.network!==invoice.network ||
      treasury.status!=='VERIFIED' || !date(treasury.verifiedAt) || treasury.verifiedAt!.getTime()<invoice.settledAt!.getTime() ||
      !hash(treasury.transactionHash) || treasury.transactionHash===invoice.transactionHash ||
      treasury.source!==invoice.address || !address(treasury.destination) || treasury.destination===treasury.source ||
      treasury.amountAtomic!==invoice.amountAtomic) {
    throw new Error('Independently verified treasury transfer required');
  }
  if (report.status!=='SETTLED' || report.currency!=='USD' || !identifier(report.reportRef) ||
      !/^[0-9a-f]{64}$/.test(report.reportDigest) || !date(report.reportedAt) ||
      report.reportedAt.getTime()<treasury.verifiedAt!.getTime() || report.reportedAt.getTime()>Date.now() ||
      report.orderId!==order.id || report.invoiceId!==invoice.id || report.treasuryId!==treasury.id ||
      report.network!==invoice.network || report.paymentHash!==invoice.transactionHash ||
      report.treasuryHash!==treasury.transactionHash || report.treasuryDestination!==treasury.destination ||
      report.amountAtomic!==treasury.amountAtomic || report.grossCents!==gross ||
      !positive(report.netCents) || !whole(report.deductionsCents) ||
      report.netCents!==gross-report.deductionsCents) {
    throw new Error('Independent net USD settlement report missing or inconsistent');
  }
  const plan={
    orderId:order.id,invoiceId:invoice.id,treasuryId:treasury.id,payerId:order.userId,
    recipientId:order.recipientUserId||order.userId,network:invoice.network,
    paymentHash:invoice.transactionHash,treasuryHash:treasury.transactionHash,treasuryDestination:treasury.destination,amountAtomic:treasury.amountAtomic,
    reportRef:report.reportRef,reportDigest:report.reportDigest,coins:order.coins,
    grossCents:gross,deductionsCents:report.deductionsCents,netCents:report.netCents,
    reportAt:report.reportedAt.toISOString(),status:'RECONCILIATION_REQUIRED' as const,
  };
  const fingerprint=createHash('sha256').update(JSON.stringify(plan)).digest('hex');
  return {...plan,fingerprint};
}
