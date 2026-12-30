import type { PrismaClient, Prisma } from '@prisma/client';
import { createHash } from 'node:crypto';
import { assertDisposableGiftFundingIntegration } from '../../services/funding-gift-transaction.port';
import { FundingLedgerLocking } from '../../services/funding-ledger-locking';
import type { StripeEvidenceOrder, StripeEvidenceCheckout, StripeSandboxEvidence } from '../../services/funding-stripe-evidence.candidate';

async function binding(db:Pick<Prisma.TransactionClient,'purchaseOrder'|'shopCardCheckout'>,orderId:string){
  const order=await db.purchaseOrder.findUnique({where:{id:orderId},select:{
    id:true,userId:true,provider:true,paymentMethod:true,paymentMode:true,currency:true,status:true,coins:true,
    amount:true,providerOrderId:true,providerReference:true,confirmedAt:true,refundedAt:true}});
  const card=await db.shopCardCheckout.findUnique({where:{orderId},select:{
    id:true,orderId:true,payerId:true,product:true,amountCents:true,sessionId:true,paymentIntentId:true,paidAt:true,settledAt:true}});
  if(!order||!card)throw new Error('Stripe sandbox order binding missing');
  return {order,card};
}
/** Disposable-only evidence journal, not a production reconciliation task.
 * The collector runs before the transaction; a binding re-read prevents
 * writing evidence for a changed local purchase. No wallet writes. */
export async function observeStripeSandboxCoinOrder(db:PrismaClient,schema:string,orderId:string,
    read:(order:StripeEvidenceOrder,card:StripeEvidenceCheckout)=>Promise<StripeSandboxEvidence>){
  assertDisposableGiftFundingIntegration();
  if(!/^funding_ci_[a-f0-9]{32}$/.test(schema))throw new Error('Disposable schema required');
  const initial=await binding(db,orderId);
  const evidence=await read(initial.order,initial.card);
  const {fingerprint,observedAt,...payload}=evidence;
  if(createHash('sha256').update(JSON.stringify(payload)).digest('hex')!==fingerprint||
    payload.orderId!==orderId||payload.checkoutId!==initial.card.id||payload.paymentIntentId!==initial.card.paymentIntentId||
    payload.sessionId!==initial.card.sessionId||payload.mode!=='test'||payload.provider!=='stripe'||payload.cashEligibleCents!==0||
    !Number.isFinite(Date.parse(observedAt))||Date.parse(observedAt)>Date.now())
    throw new Error('Invalid Stripe sandbox observation');
  const locking=new FundingLedgerLocking(schema);
  return db.$transaction(async tx=>{
    await locking.lockKeys(tx,'EVENT',['stripe-sandbox:'+orderId]);
    await tx.$queryRaw`SELECT id FROM "PurchaseOrder" WHERE id=${orderId} FOR SHARE`;
    await tx.$queryRaw`SELECT id FROM "ShopCardCheckout" WHERE "orderId"=${orderId} FOR SHARE`;
    const current=await binding(tx,orderId);
    if(JSON.stringify(initial)!==JSON.stringify(current))throw new Error('Stripe order changed during observation; retry');
    const b=locking.table('stripe_sandbox_binding'),o=locking.table('stripe_sandbox_observation');
    await tx.$executeRaw`INSERT INTO ${b}(order_id,account_id,checkout_id,session_id,intent_id,charge_id,balance_tx_id)
      VALUES(${orderId},${payload.accountId},${payload.checkoutId},${payload.sessionId},${payload.paymentIntentId},
        ${payload.chargeId},${payload.balanceTransactionId}) ON CONFLICT(order_id) DO NOTHING`;
    const rows=await tx.$queryRaw<{account_id:string;checkout_id:string;session_id:string;intent_id:string;charge_id:string;balance_tx_id:string}[]>`
      SELECT account_id,checkout_id,session_id,intent_id,charge_id,balance_tx_id FROM ${b} WHERE order_id=${orderId}`;
    const r=rows[0];
    if(!r||r.account_id!==payload.accountId||r.checkout_id!==payload.checkoutId||r.session_id!==payload.sessionId||
      r.intent_id!==payload.paymentIntentId||r.charge_id!==payload.chargeId||r.balance_tx_id!==payload.balanceTransactionId)
      throw new Error('Stripe immutable charge binding conflict');
    const changed=await tx.$executeRaw`INSERT INTO ${o}(fingerprint,order_id,observed_at,status,cash_eligible_cents,evidence)
      VALUES(${fingerprint},${orderId},${new Date(observedAt)},${payload.status},0,${JSON.stringify(payload)}::jsonb)
      ON CONFLICT(fingerprint) DO NOTHING`;
    return {evidence,replayed:changed===0};
  });
}
