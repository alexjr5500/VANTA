import type {Prisma,PrismaClient} from '@prisma/client';
import {createHash} from 'node:crypto';
import {assertDisposableGiftFundingIntegration} from '../../services/funding-gift-transaction.port';
import {FundingLedgerLocking} from '../../services/funding-ledger-locking';
import {reconcileGooglePlayEarnings,type PlayCoinBinding,type PlayPurchaseEvidence,type PlayReportArchive} from '../../services/funding-google-play-evidence.candidate';

const sha=(s:string)=>createHash('sha256').update(s).digest('hex');
type BindingRow={payer_id:string;product_id:string;account_binding:string;google_order_digest:string;token_digest:string;coins:bigint;gross_cents:bigint};
async function readBinding(db:Prisma.TransactionClient,locking:FundingLedgerLocking,orderId:string){
  const rows=await db.$queryRaw<BindingRow[]>`SELECT payer_id,product_id,account_binding,google_order_digest,token_digest,coins,gross_cents FROM ${locking.table('play_coin_binding')} WHERE order_id=${orderId}`;
  const order=await db.purchaseOrder.findUnique({where:{id:orderId},select:{id:true,userId:true,recipientUserId:true,provider:true,
    providerOrderId:true,paymentMode:true,currency:true,status:true,coins:true,amount:true,confirmedAt:true,refundedAt:true}});
  const r=rows[0];
  if(!r||!order||order.provider!=='google-play'||!order.providerOrderId||sha(order.providerOrderId)!==r.google_order_digest||
    order.userId!==r.payer_id||order.recipientUserId!==null||order.currency!=='USD'||!['live','test'].includes(order.paymentMode??'')||
    !['COMPLETED','REFUNDED'].includes(order.status)||!order.confirmedAt||
    !Number.isSafeInteger(order.coins)||BigInt(order.coins)!==r.coins||!Number.isFinite(order.amount)||order.amount<=0||
    Number(order.amount.toFixed(2))!==order.amount||Math.round(order.amount*100)!==Number(r.gross_cents))
    throw new Error('Missing or conflicting durable Play coin binding');
  const binding:PlayCoinBinding={orderId,googleOrderId:order.providerOrderId,productId:r.product_id,accountBinding:r.account_binding,
    tokenDigest:r.token_digest,quantity:1,grossUsdCents:Number(r.gross_cents)};
  const ledger=await db.walletTransaction.findMany({where:{reference:orderId,type:{in:['PURCHASE','REFUND']}},
    select:{id:true,userId:true,type:true,currency:true,status:true,amount:true},orderBy:{id:'asc'}});
  const valid=(type:string,amount:number)=>ledger.filter(t=>t.type===type&&t.userId===order.userId&&
    t.currency==='VANTA'&&t.status==='COMPLETED'&&t.amount===amount).length===1;
  if(!valid('PURCHASE',order.coins)||ledger.length!==(order.status==='REFUNDED'?2:1)||
    (order.status==='REFUNDED'&&(!order.refundedAt||!valid('REFUND',-order.coins))))
    throw new Error('Play order ledger evidence missing or ambiguous');
  return {binding,order,ledger};
}
/** Test-only reconciliation boundary. Binding rows must be created by the trusted
 * native-order adapter (synthetic fixture today), not inferred from caller inputs.
 * Purchases and report objects come from fixed-origin read-only readers. */
export async function observeGooglePlayCoinOrder(db:PrismaClient,schema:string,orderId:string,
    readPurchase:(b:PlayCoinBinding)=>Promise<PlayPurchaseEvidence>,readReports:()=>Promise<readonly PlayReportArchive[]>){
  assertDisposableGiftFundingIntegration();
  if(!/^funding_ci_[a-f0-9]{32}$/.test(schema))throw new Error('Disposable schema required');
  const locking=new FundingLedgerLocking(schema);
  const initial=await readBinding(db,locking,orderId);
  const purchase=await readPurchase(initial.binding);
  const result=reconcileGooglePlayEarnings(initial.binding,purchase,await readReports());
  if(JSON.stringify(purchase)!==JSON.stringify(await readPurchase(initial.binding)))
    throw new Error('Play purchase changed during report collection; retry');
  if(purchase.test!==(initial.order.paymentMode==='test'))throw new Error('Play purchase mode mismatch');
  // Refunds in the local ledger are independent of the provider report, and
  // must never turn into a positive reconciliation decision.
  if(initial.order.status==='REFUNDED'&&result.status!=='REVIEW_REQUIRED')
    throw new Error('Play refund report incomplete; manual review required');
  return db.$transaction(async tx=>{
    await locking.lockKeys(tx,'EVENT',['play-observation:'+orderId,...result.sources.map(s=>'play-report:'+s.period)]);
    await tx.$queryRaw`SELECT id FROM "PurchaseOrder" WHERE id=${orderId} FOR SHARE`;
    await tx.$queryRaw`SELECT id FROM "WalletTransaction" WHERE reference=${orderId} AND type IN ('PURCHASE','REFUND') FOR SHARE`;
    const current=await readBinding(tx,locking,orderId);
    if(JSON.stringify(initial)!==JSON.stringify(current))throw new Error('Play local order changed during observation; retry');
    const reports=locking.table('play_report_generation');
    for(const s of result.sources){
      await tx.$executeRaw`INSERT INTO ${reports}(period,generation,archive_digest,csv_digest)
        VALUES(${s.period},${s.generation},${s.digest},${s.csvDigest}) ON CONFLICT(period) DO NOTHING`;
      const rows=await tx.$queryRaw<{generation:string;archive_digest:string;csv_digest:string}[]>`
        SELECT generation,archive_digest,csv_digest FROM ${reports} WHERE period=${s.period}`;
      if(rows[0]?.generation!==s.generation||rows[0]?.archive_digest!==s.digest||rows[0]?.csv_digest!==s.csvDigest)
        throw new Error('Play report generation changed; manual amendment review required');
    }
    const changed=await tx.$executeRaw`INSERT INTO ${locking.table('play_observation')}(fingerprint,order_id,status,cash_eligible_cents,evidence)
      VALUES(${result.fingerprint},${orderId},${result.status},0,${JSON.stringify(result)}::jsonb) ON CONFLICT(fingerprint) DO NOTHING`;
    return {evidence:result,replayed:changed===0};
  },{isolationLevel:'ReadCommitted',timeout:20000});
}
