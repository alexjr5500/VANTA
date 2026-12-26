/** Disposable-only signed external refund/dispute intake for an already
 * staged settlement. No payout, balance mutation, or automatic liability
 * release. A real authenticated provider report adapter is still required. */
import type { Prisma } from '@prisma/client';
import { FundingLedgerLocking } from '../../services/funding-ledger-locking';
import { authenticateFundingReport, FundingReportEnvelope, FundingReportTrust } from '../../services/funding-report-auth.candidate';
import { assertDisposableGiftFundingIntegration } from '../../services/funding-gift-transaction.port';
const id=(x:unknown):x is string=>typeof x==='string'&&/^[A-Za-z0-9._:-]{1,140}$/.test(x);
const digest=(x:unknown):x is string=>typeof x==='string'&&/^[0-9a-f]{64}$/.test(x);
export async function stageSettlementAdjustment(tx:Prisma.TransactionClient,schema:string,envelope:FundingReportEnvelope,trust:FundingReportTrust) {
  assertDisposableGiftFundingIntegration();
  if(!/^funding_ci_[a-f0-9]{32}$/.test(schema)) throw new Error('Disposable funding schema required');
  const auth=authenticateFundingReport(envelope,'SETTLEMENT_ADJUSTMENT',trust), p=auth.payload;
  if(!id(p.orderId)||!id(p.reportRef)||!id(p.externalRef)||!digest(p.reportDigest)||!digest(p.settlementFingerprint)||
      p.currency!=='USD'||typeof p.amountCents!=='number'||!Number.isSafeInteger(p.amountCents)||p.amountCents<=0||
      typeof p.reportedAt!=='string'||typeof p.network!=='string') throw new Error('Invalid signed adjustment report');
  const kind=p.kind;
  if(kind!=='REFUND_CONFIRMED'&&kind!=='DISPUTE_OPEN') throw new Error('Unsupported adjustment kind on dedicated crypto rail');
  const refundHash=p.refundHash;
  if(kind==='REFUND_CONFIRMED' ? typeof refundHash!=='string'||!/^0x[0-9a-f]{64}$/.test(refundHash) : refundHash!==null) {
    throw new Error('Verified refund reference required or unexpected refund reference');
  }
  const reportAt=new Date(p.reportedAt);
  if(!Number.isFinite(reportAt.getTime())||reportAt.getTime()>Date.now()) throw new Error('Invalid adjustment report time');
  const locking=new FundingLedgerLocking(schema);
  await locking.lockKeys(tx,'EVENT',['settlement:'+p.orderId]);
  const rows=await tx.$queryRaw<{fingerprint:string;network:string;gross:bigint;reportAt:Date}[]>`
    SELECT fingerprint,network,gross_cents AS gross,report_at AS "reportAt" FROM ${locking.table('purchase_settlement')}
    WHERE order_id=${p.orderId} FOR UPDATE`;
  const settlement=rows[0];
  if(!settlement||settlement.fingerprint!==p.settlementFingerprint||settlement.network!==p.network||
      BigInt(p.amountCents)>settlement.gross||reportAt<settlement.reportAt) throw new Error('Adjustment does not match staged purchase settlement');
  const existing=await tx.$queryRaw<{digest:string;signer:string}[]>`SELECT signed_payload_digest AS digest,signer_key_id AS signer FROM ${locking.table('settlement_adjustment')} WHERE report_ref=${p.reportRef}`;
  if(existing.length) {
    if(existing[0].digest!==auth.payloadDigest||existing[0].signer!==auth.keyId) throw new Error('Adjustment evidence conflicts with prior report');
    return {orderId:p.orderId,kind,status:'REVIEW_REQUIRED' as const,replayed:true};
  }
  await tx.$executeRaw`INSERT INTO ${locking.table('settlement_adjustment')}(report_ref,order_id,external_ref,kind,refund_hash,
    amount_cents,report_digest,signer_key_id,signed_payload_digest,report_at)
    VALUES (${p.reportRef},${p.orderId},${p.externalRef},${kind},${refundHash as string|null},${BigInt(p.amountCents)},
      ${p.reportDigest},${auth.keyId},${auth.payloadDigest},${reportAt})`;
  return {orderId:p.orderId,kind,status:'REVIEW_REQUIRED' as const,replayed:false};
}
