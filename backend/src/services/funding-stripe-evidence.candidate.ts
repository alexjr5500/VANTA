import { createHash } from 'node:crypto';

/**
 * Read-only Stripe SANDBOX evidence collector. No checkout, payout, refund or
 * dispute mutation, no route, background worker or production factory.
 * Only a restricted test key is accepted. Available Stripe balance is NOT
 * bank settlement or cash backing. Every result has zero eligible cash.
 */
type Obj = Record<string, unknown>;
export type StripeEvidenceOrder = Readonly<{
  id:string;userId:string;provider:string;paymentMethod:string|null;paymentMode:string|null;
  currency:string;status:string;coins:number;amount:number;providerOrderId:string|null;providerReference:string|null;
  confirmedAt:Date|null;refundedAt:Date|null;
}>;
export type StripeEvidenceCheckout = Readonly<{
  id:string;orderId:string;payerId:string;product:string;amountCents:number;
  sessionId:string|null;paymentIntentId:string|null;paidAt:Date|null;settledAt:Date|null;
}>;
const object=(v:unknown):Obj=>{
  if(!v||typeof v!=='object'||Array.isArray(v))throw new Error('Invalid Stripe evidence object');
  return v as Obj;
};
const integer=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0;
const positive=(v:unknown):v is number=>integer(v)&&v>0;
const id=(v:unknown,prefix:string):v is string=>typeof v==='string'&&v.startsWith(prefix)&&
  v.length>prefix.length&&v.length<=150&&/^[A-Za-z0-9_]+$/.test(v);
const time=(v:Date|null)=>v instanceof Date&&Number.isFinite(v.getTime());
const digest=(v:unknown)=>createHash('sha256').update(JSON.stringify(v)).digest('hex');

// USD and AUD both have two decimal places. Support the observed USD -> AUD
// sandbox cohort only; unknown settlement currencies remain review blockers.
// Interpret the provider's decimal FX rate exactly, rounding to the nearest
// settlement minor unit (positive half-up). Never estimate a USD fee or net.
function convertedMinor(gross:number,rate:unknown):number|null{
  if(typeof rate!=='number'||!Number.isFinite(rate)||rate<=0)return null;
  const parts=/^(\d+)(?:\.(\d+))?$/.exec(String(rate));
  if(!parts)return null;
  const fraction=parts[2]??'';
  const denominator=BigInt('1'+'0'.repeat(fraction.length));
  const numerator=BigInt(gross)*BigInt(parts[1]+fraction);
  const rounded=Number((numerator*BigInt(2)+denominator)/(denominator*BigInt(2)));
  return positive(rounded)?rounded:null;
}
function validateBalance(balance:Obj,balanceId:string,chargeId:string,gross:number){
  if(balance.object!=='balance_transaction'||balance.id!==balanceId||balance.source!==chargeId||
    balance.type!=='charge'||balance.reporting_category!=='charge'||
    (balance.balance_type!==undefined&&balance.balance_type!=='payments')||
    !positive(balance.amount)||!integer(balance.fee)||!integer(balance.net)||balance.net!==balance.amount-balance.fee||
    !positive(balance.available_on)||!['available','pending'].includes(String(balance.status)))
    throw new Error('Stripe balance transaction does not match captured charge');
  if(balance.currency!=='usd'&&balance.currency!=='aud')
    throw new Error('Unsupported Stripe sandbox settlement currency');
  if(balance.currency==='usd'?(balance.exchange_rate!==null||balance.amount!==gross):
    convertedMinor(gross,balance.exchange_rate)!==balance.amount)
    throw new Error('Stripe balance FX amount does not match captured charge');
  return {settlementCurrency:balance.currency==='usd'?'USD' as const:'AUD' as const,
    settlementGrossMinor:balance.amount,settlementFeeMinor:balance.fee,settlementNetMinor:balance.net,
    settlementExchangeRate:balance.exchange_rate as number|null,settlementAvailableOn:balance.available_on};
}
function assertBinding(order:StripeEvidenceOrder,card:StripeEvidenceCheckout){
  const gross=Math.round(order.amount*100);
  if(order.provider!=='stripe'||order.paymentMode!=='test'||order.paymentMethod!=='stripe-card'||order.currency!=='USD'||
      !['COMPLETED','REFUNDED'].includes(order.status)||!positive(order.coins)||!positive(gross)||
      Number(order.amount.toFixed(2))!==order.amount||!time(order.confirmedAt)||
      card.product!=='coins'||card.orderId!==order.id||card.payerId!==order.userId||card.amountCents!==gross||
      !id(card.sessionId,'cs_test_')||!id(card.paymentIntentId,'pi_')||order.providerOrderId!=='test:'+order.id||order.providerReference!==null||
      !time(card.paidAt)||!time(card.settledAt)||card.paidAt!.getTime()>order.confirmedAt!.getTime()||
      card.settledAt!.getTime()<order.confirmedAt!.getTime())
    throw new Error('Completed Stripe sandbox coin checkout binding required');
  return {gross,sessionId:card.sessionId,intentId:card.paymentIntentId};
}
function linked(v:unknown,expected:string){return v===expected;}
function boundedList(v:Obj,prefix:string){
  if(v.object!=='list'||v.has_more!==false||!Array.isArray(v.data)||v.data.length>100)
    throw new Error('Incomplete Stripe adjustment list; manual review required');
  const rows=v.data.map(object);
  const seen=new Set<string>();
  for(const row of rows){
    if(!id(row.id,prefix)||seen.has(row.id))throw new Error('Duplicate or malformed Stripe adjustment');
    seen.add(row.id);
  }
  return rows.sort((a,b)=>String(a.id).localeCompare(String(b.id)));
}
function snapshotCharge(c:Obj){
  return [c.id,c.payment_intent,c.balance_transaction,c.livemode,c.paid,c.captured,c.status,c.currency,c.amount,
    c.amount_captured,c.amount_refunded,c.refunded,c.disputed];
}
function validateCharge(c:Obj,chargeId:string,intentId:string,gross:number){
  if(c.object!=='charge'||c.id!==chargeId||c.livemode!==false||c.paid!==true||c.captured!==true||
    c.status!=='succeeded'||c.currency!=='usd'||c.amount!==gross||c.amount_captured!==gross||
    !linked(c.payment_intent,intentId)||!id(c.balance_transaction,'txn_')||!integer(c.amount_refunded)||
    c.amount_refunded>gross||typeof c.refunded!=='boolean'||c.refunded!==(c.amount_refunded===gross)||
    typeof c.disputed!=='boolean'||object(c.payment_method_details).type!=='card'||
    c.transfer!=null||c.destination!=null||c.transfer_data!=null||c.on_behalf_of!=null||c.application_fee!=null||c.application_fee_amount!=null)
    throw new Error('Stripe charge evidence does not match checkout');
  return {balanceId:c.balance_transaction,refunded:c.amount_refunded,disputed:c.disputed};
}
const refundStatuses=new Set(['succeeded','pending','requires_action','failed','canceled']);
const disputeStatuses=new Set(['warning_needs_response','warning_under_review','warning_closed','needs_response','under_review','won','lost','charge_refunded']);

/** Credentials and account ID are server/operator supplied, never order input.
 * fetch injection is an internal test seam. Requests are fixed-host GET only
 * and reject redirects. No raw provider response or credential is returned. */
export function createStripeSandboxEvidenceReader(restrictedKey:string,expectedAccount:string,fetcher:typeof fetch=fetch){
  if(!/^rk_test_[A-Za-z0-9_]{10,200}$/.test(restrictedKey)||!id(expectedAccount,'acct_'))
    throw new Error('Restricted Stripe sandbox credential and pinned account required');
  const get=async(path:string,query?:Record<string,string>):Promise<Obj>=>{
    const url=new URL('https://api.stripe.com/v1/'+path);
    for(const [key,value] of Object.entries(query??{}))url.searchParams.set(key,value);
    try{
      const response=await fetcher(url,{method:'GET',redirect:'error',
        headers:{Authorization:'Bearer '+restrictedKey,'Stripe-Version':'2024-06-20',Accept:'application/json'},
        signal:AbortSignal.timeout(10000)});
      if(!response.ok)throw new Error('HTTP request failed');
      const raw=await response.text();
      if(Buffer.byteLength(raw,'utf8')>4*1024*1024)throw new Error('Evidence exceeds limit');
      return object(JSON.parse(raw));
    }catch{throw new Error('Stripe sandbox evidence retrieval failed');}
  };
  return async(order:StripeEvidenceOrder,card:StripeEvidenceCheckout)=>{
    const b=assertBinding(order,card);
    // Account endpoint identifies the account of the supplied credential.
    const account=await get('account');
    if(account.object!=='account'||account.id!==expectedAccount)throw new Error('Stripe account mismatch');
    const session=await get('checkout/sessions/'+b.sessionId);
    const sm=object(session.metadata);
    if(session.object!=='checkout.session'||session.id!==b.sessionId||session.livemode!==false||
      session.mode!=='payment'||session.status!=='complete'||session.payment_status!=='paid'||
      session.currency!=='usd'||session.amount_total!==b.gross||session.client_reference_id!==card.id||
      sm.vantaCheckoutId!==card.id||sm.vantaOrderId!==order.id||sm.product!=='coins'||session.payment_intent!==b.intentId)
      throw new Error('Stripe session does not match order');
    const intent=await get('payment_intents/'+b.intentId);
    const im=object(intent.metadata);
    if(intent.object!=='payment_intent'||intent.id!==b.intentId||intent.livemode!==false||intent.status!=='succeeded'||
      intent.currency!=='usd'||intent.amount!==b.gross||intent.amount_received!==b.gross||
      im.vantaCheckoutId!==card.id||im.vantaOrderId!==order.id||!id(intent.latest_charge,'ch_'))
      throw new Error('Stripe intent does not match order');
    const chargeId=intent.latest_charge;
    const first=await get('charges/'+chargeId);
    const c=validateCharge(first,chargeId,b.intentId,b.gross);
    const balance=await get('balance_transactions/'+c.balanceId);
    const settlement=validateBalance(balance,c.balanceId,chargeId,b.gross);
    const refundList=boundedList(await get('refunds',{charge:chargeId,limit:'100'}),'re_');
    const disputeList=boundedList(await get('disputes',{charge:chargeId,limit:'100'}),'du_');
    const refunds=refundList.map(r=>{
      if(r.object!=='refund'||r.charge!==chargeId||r.payment_intent!==b.intentId||r.currency!=='usd'||
        !positive(r.amount)||r.amount>b.gross||!refundStatuses.has(String(r.status))||!positive(r.created)||
        (r.balance_transaction!==null&&!id(r.balance_transaction,'txn_'))||
        (r.status==='succeeded'&&!id(r.balance_transaction,'txn_')))
        throw new Error('Stripe refund evidence mismatch');
      return {id:String(r.id),amountCents:r.amount,status:String(r.status),
        balanceTransaction:r.balance_transaction as string|null,created:r.created};
    });
    const disputes=disputeList.map(d=>{
      if(d.object!=='dispute'||d.livemode!==false||d.charge!==chargeId||d.payment_intent!==b.intentId||
        d.currency!=='usd'||!positive(d.amount)||d.amount>b.gross||!positive(d.created)||
        !disputeStatuses.has(String(d.status))||!Array.isArray(d.balance_transactions)||d.balance_transactions.length>100)
        throw new Error('Stripe dispute evidence mismatch');
      const refs=d.balance_transactions.map(v=>object(v).id);
      if(refs.some(v=>!id(v,'txn_'))||new Set(refs).size!==refs.length)throw new Error('Malformed dispute balance evidence');
      return {id:String(d.id),amountCents:d.amount,status:String(d.status),created:d.created,
        balanceTransactions:(refs as string[]).sort()};
    });
    const successfulRefundCents=refunds.filter(r=>r.status==='succeeded').reduce((sum,r)=>sum+r.amountCents,0);
    if(!integer(successfulRefundCents)||successfulRefundCents>b.gross||successfulRefundCents!==c.refunded||
      (c.disputed&&!disputes.length))throw new Error('Incomplete or conflicting Stripe adjustment evidence');
    // A second charge read detects changes during the non-atomic provider scan.
    const last=await get('charges/'+chargeId);
    validateCharge(last,chargeId,b.intentId,b.gross);
    if(digest(snapshotCharge(last))!==digest(snapshotCharge(first)))throw new Error('Stripe charge changed during reconciliation; retry');
    const allRefs=[c.balanceId,...refunds.flatMap(r=>r.balanceTransaction?[r.balanceTransaction]:[]),...disputes.flatMap(d=>d.balanceTransactions)];
    if(new Set(allRefs).size!==allRefs.length)throw new Error('Reused Stripe balance transaction reference');
    // A lost dispute is provider-reported principal, not proved net loss.
    // Do not add it to refunds, subtract it from wallet balances, or release a hold.
    const lostDisputeCents=disputes.filter(d=>d.status==='lost').reduce((sum,d)=>sum+d.amountCents,0);
    if(!integer(lostDisputeCents)||lostDisputeCents>b.gross)throw new Error('Conflicting Stripe dispute amounts');
    const balanceAvailable=balance.status==='available'&&settlement.settlementAvailableOn<=Math.floor(Date.now()/1000);
    const review=refunds.length>0||disputes.length>0||c.disputed||order.status==='REFUNDED'||order.refundedAt!==null;
    const evidence={version:2,provider:'stripe',mode:'test',accountId:expectedAccount,orderId:order.id,checkoutId:card.id,
      sessionId:b.sessionId,paymentIntentId:b.intentId,chargeId,balanceTransactionId:c.balanceId,
      purchaseCurrency:'USD',grossCents:b.gross,...settlement,balanceAvailable,
      successfulRefundCents,lostDisputeCents,refunds,disputes,
      status:review?'REVIEW_REQUIRED':balanceAvailable?'SANDBOX_BALANCE_AVAILABLE':'SANDBOX_BALANCE_PENDING',
      cashEligibleCents:0 as const};
    return {...evidence,fingerprint:digest(evidence),observedAt:new Date().toISOString()};
  };
}
export type StripeSandboxEvidence=Awaited<ReturnType<ReturnType<typeof createStripeSandboxEvidenceReader>>>;
