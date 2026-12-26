/** Disposable-only integration of actual order, invoice and treasury rows.
 * No network call, wallet credit, funding root mint or HTTP route.
 * Report is a trusted synthetic fixture, not a provider-authenticated API. */
import type { Prisma } from '@prisma/client';
import { FundingLedgerLocking } from '../../services/funding-ledger-locking';
import { planReconciledCoinSettlement, ReconciledSettlementReport } from '../../services/funding-settlement.model';
import { authenticateFundingReport, FundingReportEnvelope, FundingReportTrust } from '../../services/funding-report-auth.candidate';
import { assertDisposableGiftFundingIntegration } from '../../services/funding-gift-transaction.port';

export async function stageVerifiedCoinSettlement(tx:Prisma.TransactionClient,schema:string,envelope:FundingReportEnvelope,trust:FundingReportTrust) {
  assertDisposableGiftFundingIntegration();
  if (!/^funding_ci_[a-f0-9]{32}$/.test(schema)) throw new Error('Disposable funding schema required');
  const authenticated=authenticateFundingReport(envelope,'COIN_SETTLEMENT',trust);
  const report={...authenticated.payload,reportedAt:new Date(String(authenticated.payload.reportedAt))} as unknown as ReconciledSettlementReport;
  if (![report.orderId,report.invoiceId,report.treasuryId].every(value=>typeof value==='string'&&/^[A-Za-z0-9._:-]{1,140}$/.test(value))) {
    throw new Error('Invalid signed settlement order identity');
  }
  const locking=new FundingLedgerLocking(schema);
  // Match existing refund/fulfilment lock order: invoice -> order.
  // Invoice lock also serializes existing support-case creation/review.
  const invoiceLock=await tx.$queryRaw<{id:string}[]>`SELECT "id" FROM "ShopCryptoInvoice" WHERE "id"=${report.invoiceId} FOR UPDATE`;
  if (invoiceLock.length!==1) throw new Error('Settlement invoice not found');
  const orderLock=await tx.$queryRaw<{id:string}[]>`SELECT "id" FROM "PurchaseOrder" WHERE "id"=${report.orderId} FOR UPDATE`;
  if (orderLock.length!==1) throw new Error('Settlement order not found');
  const treasuryLock=await tx.$queryRaw<{id:string}[]>`SELECT "id" FROM "ShopTreasuryTransfer" WHERE "id"=${report.treasuryId} FOR UPDATE`;
  if (treasuryLock.length!==1) throw new Error('Settlement treasury transfer not found');
  await locking.lockKeys(tx,'EVENT',['settlement:'+report.orderId]);
  const [order,invoice,treasury,supportCase]=await Promise.all([
    tx.purchaseOrder.findUniqueOrThrow({where:{id:report.orderId}}),
    tx.shopCryptoInvoice.findUniqueOrThrow({where:{id:report.invoiceId}}),
    tx.shopTreasuryTransfer.findUniqueOrThrow({where:{id:report.treasuryId}}),
    tx.shopCryptoCase.findUnique({where:{invoiceId:report.invoiceId}}),
  ]);
  const plan=planReconciledCoinSettlement(order,invoice,treasury,supportCase,report);
  const existing=await tx.$queryRaw<{fingerprint:string; digest:string; signer:string}[]>`SELECT fingerprint,signed_payload_digest AS digest,signer_key_id AS signer FROM ${locking.table('purchase_settlement')} WHERE order_id=${plan.orderId}`;
  if(existing.length) {
    if(existing[0].fingerprint!==plan.fingerprint || existing[0].digest!==authenticated.payloadDigest || existing[0].signer!==authenticated.keyId) throw new Error('Settlement evidence conflicts with prior reconciliation');
    return {...plan,replayed:true};
  }
  await tx.$executeRaw`INSERT INTO ${locking.table('purchase_settlement')}(order_id,invoice_id,treasury_id,payer_id,recipient_id,
    network,payment_hash,treasury_hash,treasury_destination,amount_atomic,report_ref,report_digest,signer_key_id,signed_payload_digest,coins,gross_cents,deductions_cents,net_cents,fingerprint,report_at)
    VALUES (${plan.orderId},${plan.invoiceId},${plan.treasuryId},${plan.payerId},${plan.recipientId},${plan.network},
      ${plan.paymentHash},${plan.treasuryHash},${plan.treasuryDestination},${plan.amountAtomic},${plan.reportRef},${plan.reportDigest},${authenticated.keyId},${authenticated.payloadDigest},${BigInt(plan.coins)},${BigInt(plan.grossCents)},
      ${BigInt(plan.deductionsCents)},${BigInt(plan.netCents)},${plan.fingerprint},${new Date(plan.reportAt)})`;
  return {...plan,replayed:false};
}
