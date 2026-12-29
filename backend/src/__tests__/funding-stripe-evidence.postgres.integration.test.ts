import { PrismaClient } from '@prisma/client';
import { randomUUID, createHash } from 'node:crypto';
import { createStripeSandboxEvidenceReader, StripeEvidenceOrder, StripeEvidenceCheckout } from '../services/funding-stripe-evidence.candidate';
import { FundingLedgerPrototype } from './helpers/funding-ledger.prototype';
import { FundingLedgerLocking } from '../services/funding-ledger-locking';
import { observeStripeSandboxCoinOrder } from './helpers/funding-stripe-evidence.prototype';

// Synthetic credentials and mocked HTTP only. No provider request leaves CI.
const key=['rk','test','syntheticfixture123'].join('_'),account='acct_synthetic';
const uid=()=>randomUUID().replace(/-/g,'');
const date=new Date(Date.now()-60000);
function fixture(){
  const id='ord_'+uid(),owner='payer_'+uid(),cardId='card_'+uid(),
    sessionId='cs_test_'+uid(),intentId='pi_'+uid(),chargeId='ch_'+uid(),balanceId='txn_'+uid();
  const order:StripeEvidenceOrder={id,userId:owner,provider:'stripe',paymentMethod:'stripe-card',paymentMode:'test',
    currency:'USD',status:'COMPLETED',coins:1000,amount:10,providerOrderId:'test:'+id,providerReference:null,
    confirmedAt:date,refundedAt:null};
  const card:StripeEvidenceCheckout={id:cardId,orderId:id,payerId:owner,product:'coins',amountCents:1000,
    sessionId,paymentIntentId:intentId,paidAt:date,settledAt:date};
  const metadata={vantaOrderId:id,vantaCheckoutId:cardId};
  const path={
    account:'/v1/account',session:'/v1/checkout/sessions/'+sessionId,intent:'/v1/payment_intents/'+intentId,
    charge:'/v1/charges/'+chargeId,balance:'/v1/balance_transactions/'+balanceId,refunds:'/v1/refunds',disputes:'/v1/disputes'
  };
  const objects:Record<string,Record<string,any>>={
    [path.account]:{object:'account',id:account,email:'never-persist@example.invalid'},
    [path.session]:{object:'checkout.session',id:sessionId,livemode:false,mode:'payment',status:'complete',payment_status:'paid',
      currency:'usd',amount_total:1000,client_reference_id:cardId,metadata:{...metadata,product:'coins'},payment_intent:intentId},
    [path.intent]:{object:'payment_intent',id:intentId,livemode:false,status:'succeeded',currency:'usd',
      amount:1000,amount_received:1000,metadata,latest_charge:chargeId},
    [path.charge]:{object:'charge',id:chargeId,livemode:false,paid:true,captured:true,status:'succeeded',currency:'usd',
      amount:1000,amount_captured:1000,amount_refunded:0,refunded:false,disputed:false,
      payment_intent:intentId,balance_transaction:balanceId,payment_method_details:{type:'card',card:{last4:'4242'}},
      transfer:null,transfer_data:null,on_behalf_of:null,application_fee:null,application_fee_amount:null},
    [path.balance]:{object:'balance_transaction',id:balanceId,amount:1000,source:chargeId,fee:55,net:945,currency:'usd',
      type:'charge',reporting_category:'charge',exchange_rate:null,status:'available',available_on:Math.floor(date.getTime()/1000)},
    [path.refunds]:{object:'list',has_more:false,data:[]},
    [path.disputes]:{object:'list',has_more:false,data:[]}
  };
  const calls:string[]=[];
  let hook:((p:string)=>void)|undefined;
  const fetcher:typeof fetch=async(input,options)=>{
    const url=new URL(String(input)),p=url.pathname;
    expect(url.origin).toBe('https://api.stripe.com');
    expect(options?.method).toBe('GET');expect(options?.redirect).toBe('error');
    expect(new Headers(options?.headers).get('Authorization')).toBe('Bearer '+key);
    expect(new Headers(options?.headers).get('Stripe-Version')).toBe('2024-06-20');
    if(p===path.refunds||p===path.disputes){
      expect(url.searchParams.get('charge')).toBe(chargeId);
      expect(url.searchParams.get('limit')).toBe('100');
    }
    calls.push(p);hook?.(p);
    return objects[p]?new Response(JSON.stringify(objects[p]),{status:200}):new Response('',{status:404});
  };
  const read=createStripeSandboxEvidenceReader(key,account,fetcher);
  function refund(amount=200){
    objects[path.charge].amount_refunded=amount;
    objects[path.refunds].data=[{object:'refund',id:'re_'+uid(),charge:chargeId,payment_intent:intentId,
      amount,currency:'usd',status:'succeeded',created:Math.floor(date.getTime()/1000),balance_transaction:'txn_'+uid()}];
  }
  function dispute(status='lost'){
    objects[path.charge].disputed=true;
    objects[path.disputes].data=[{object:'dispute',id:'du_'+uid(),livemode:false,charge:chargeId,payment_intent:intentId,
      amount:600,currency:'usd',status,created:Math.floor(date.getTime()/1000),
      balance_transactions:[{id:'txn_'+uid()}],evidence:{customer_email_address:'private@example.invalid'}}];
  }
  return {order,card,path,objects,calls,read,fetcher,refund,dispute,onRequest:(fn:(p:string)=>void)=>{hook=fn;}};
}
describe('read-only Stripe sandbox evidence collector',()=>{
  test('uses authenticated GETs, validates provider net balance, excludes PII and always yields zero backing',async()=>{
    const f=fixture(),report=await f.read(f.order,f.card);
    expect(f.calls).toEqual([f.path.account,f.path.session,f.path.intent,f.path.charge,
      f.path.balance,f.path.refunds,f.path.disputes,f.path.charge]);
    expect(report).toMatchObject({version:2,purchaseCurrency:'USD',grossCents:1000,settlementCurrency:'USD',
      settlementGrossMinor:1000,settlementFeeMinor:55,settlementNetMinor:945,settlementExchangeRate:null,
      status:'SANDBOX_BALANCE_AVAILABLE',cashEligibleCents:0,successfulRefundCents:0,lostDisputeCents:0});
    expect(JSON.stringify(report)).not.toMatch(/never-persist|4242|syntheticfixture123/);
    expect((await f.read(f.order,f.card)).fingerprint).toBe(report.fingerprint);
    f.objects[f.path.balance].status='pending';
    expect(await f.read(f.order,f.card)).toMatchObject({status:'SANDBOX_BALANCE_PENDING',cashEligibleCents:0});
  });
  test('reconciles a $1 USD checkout with pending AUD balance, keeping currency amounts separate',async()=>{
    const f=fixture();
    const order={...f.order,amount:1,coins:100},card={...f.card,amountCents:100};
    f.objects[f.path.session].amount_total=100;
    Object.assign(f.objects[f.path.intent],{amount:100,amount_received:100});
    Object.assign(f.objects[f.path.charge],{amount:100,amount_captured:100});
    const balance=f.objects[f.path.balance];
    Object.assign(balance,{currency:'aud',amount:154,fee:39,net:115,exchange_rate:1.5356,status:'pending',balance_type:'payments'});
    const report=await f.read(order,card);
    expect(report).toMatchObject({version:2,purchaseCurrency:'USD',grossCents:100,
      settlementCurrency:'AUD',settlementGrossMinor:154,settlementFeeMinor:39,settlementNetMinor:115,
      settlementExchangeRate:1.5356,status:'SANDBOX_BALANCE_PENDING',balanceAvailable:false,cashEligibleCents:0});
    expect(report).not.toHaveProperty('feeCents');expect(report).not.toHaveProperty('netProviderBalanceCents');
    expect(f.calls).toEqual([f.path.account,f.path.session,f.path.intent,f.path.charge,f.path.balance,
      f.path.refunds,f.path.disputes,f.path.charge]);
    expect((await f.read(order,card)).fingerprint).toBe(report.fingerprint);
    balance.status='available';
    expect(await f.read(order,card)).toMatchObject({status:'SANDBOX_BALANCE_AVAILABLE',cashEligibleCents:0});
    // A dispute remains an order-currency event; even available converted funds
    // in the sandbox cannot be treated as bank settlement or cash backing.
    f.dispute('needs_response');
    f.objects[f.path.disputes].data[0].amount=100;
    expect(await f.read(order,card)).toMatchObject({status:'REVIEW_REQUIRED',cashEligibleCents:0});
  });
  test('rejects unsafe FX, currency mismatches and wrong balance arithmetic; accepts exact half-up rounding',async()=>{
    const f=fixture(),balance=f.objects[f.path.balance];
    const valid={...balance,currency:'aud',amount:1540,fee:390,net:1150,exchange_rate:1.54};
    for(const bad of [{exchange_rate:null},{exchange_rate:0},{exchange_rate:-1.54},
      {exchange_rate:'1.54'},{exchange_rate:1.53},{currency:'eur'},{currency:'usd'},
      {amount:1539,net:1149},{fee:389},{net:1151},{balance_type:'risk_reserved'},
      {source:'ch_wrong'},{type:'refund'}]){
      Object.assign(balance,valid,bad);
      await expect(f.read(f.order,f.card)).rejects.toThrow(/balance|settlement currency/i);
      // Reset between cases, including optional fields not in the original fixture.
      for(const field of Object.keys(bad))if(!(field in valid))delete balance[field];
    }
    Object.assign(balance,valid,{exchange_rate:1.5395}); // 1000 * 1.5395 = 1539.5
    expect(await f.read(f.order,f.card)).toMatchObject({settlementGrossMinor:1540,cashEligibleCents:0});
  });
  test('refuses live and nonrestricted keys, live orders, wrong local binding and wrong provider account',async()=>{
    const f=fixture();
    for(const k of [['rk','live','dummy1234567'].join('_'),['sk','test','dummy1234567'].join('_')])
      expect(()=>createStripeSandboxEvidenceReader(k,account,f.fetcher)).toThrow(/Restricted/);
    await expect(f.read({...f.order,paymentMode:'live'},f.card)).rejects.toThrow(/binding/);
    await expect(f.read(f.order,{...f.card,payerId:'different'})).rejects.toThrow(/binding/);
    expect(f.calls).toHaveLength(0);
    f.objects[f.path.account].id='acct_wrong';
    await expect(f.read(f.order,f.card)).rejects.toThrow(/account mismatch/);
  });
  test('rejects mismatched order metadata, live provider charge, foreign balance source and incorrect net',async()=>{
    const f=fixture();
    f.objects[f.path.session].metadata.vantaOrderId='different';
    await expect(f.read(f.order,f.card)).rejects.toThrow(/session/);
    f.objects[f.path.session].metadata.vantaOrderId=f.order.id;
    f.objects[f.path.charge].livemode=true;
    await expect(f.read(f.order,f.card)).rejects.toThrow(/charge/);
    f.objects[f.path.charge].livemode=false;
    f.objects[f.path.balance].source='ch_foreign';
    await expect(f.read(f.order,f.card)).rejects.toThrow(/balance/);
    f.objects[f.path.balance].source=f.objects[f.path.charge].id;
    f.objects[f.path.balance].net=1000;
    await expect(f.read(f.order,f.card)).rejects.toThrow(/balance/);
  });
  test('records refund and open/lost/won dispute separately, never claims recoverable loss or withdrawable money',async()=>{
    const f=fixture();f.refund();f.dispute('needs_response');
    const open=await f.read(f.order,f.card);
    expect(open).toMatchObject({successfulRefundCents:200,lostDisputeCents:0,status:'REVIEW_REQUIRED',cashEligibleCents:0});
    f.objects[f.path.disputes].data[0].status='lost';
    const lost=await f.read(f.order,f.card);
    expect(lost).toMatchObject({successfulRefundCents:200,lostDisputeCents:600,status:'REVIEW_REQUIRED',cashEligibleCents:0});
    expect(lost.fingerprint).not.toBe(open.fingerprint);
    expect(JSON.stringify(lost)).not.toContain('private@example.invalid');
    f.objects[f.path.disputes].data[0].status='won';
    expect(await f.read(f.order,f.card)).toMatchObject({lostDisputeCents:0,status:'REVIEW_REQUIRED',cashEligibleCents:0});
  });
  test('fails closed for incomplete list, duplicate adjustment, conflicting refund and reused balance reference',async()=>{
    const f=fixture();f.refund();f.dispute();
    f.objects[f.path.refunds].has_more=true;
    await expect(f.read(f.order,f.card)).rejects.toThrow(/Incomplete/);
    f.objects[f.path.refunds].has_more=false;
    const original=f.objects[f.path.refunds].data[0];
    f.objects[f.path.refunds].data.push(original);
    await expect(f.read(f.order,f.card)).rejects.toThrow(/Duplicate/);
    f.objects[f.path.refunds].data=[original];f.objects[f.path.charge].amount_refunded=300;
    await expect(f.read(f.order,f.card)).rejects.toThrow(/conflicting/i);
    f.objects[f.path.charge].amount_refunded=200;
    original.balance_transaction=f.objects[f.path.balance].id;
    await expect(f.read(f.order,f.card)).rejects.toThrow(/Reused/);
  });
  test('rejects changing provider charge during scan and redacts transport failures',async()=>{
    const f=fixture();let n=0;
    f.onRequest(p=>{if(p===f.path.charge&&++n===2){f.objects[p].disputed=true;}});
    await expect(f.read(f.order,f.card)).rejects.toThrow(/changed during/);
    const denied=createStripeSandboxEvidenceReader(key,account,async()=>new Response('secret error '+key,{status:403}));
    await expect(denied(f.order,f.card)).rejects.toThrow(/^Stripe sandbox evidence retrieval failed$/);
  });
});
const url=process.env.VANTA_CI_FINANCE_DATABASE_URL;
(url?describe:describe.skip)('Stripe sandbox observations against disposable VANTA orders',()=>{
  let ledger:FundingLedgerPrototype,db:PrismaClient,locking:FundingLedgerLocking;
  const users:string[]=[],orders:string[]=[];
  beforeAll(async()=>{
    ledger=new FundingLedgerPrototype(url!);
    db=new PrismaClient({datasources:{db:{url:url!}}});
    locking=new FundingLedgerLocking(ledger.schema);await ledger.open();
  },30000);
  afterAll(async()=>{
    try{if(db){await db.shopCardCheckout.deleteMany({where:{orderId:{in:orders}}});
      await db.user.deleteMany({where:{id:{in:users}}});}}
    finally{try{if(ledger)await ledger.close();}finally{if(db)await db.$disconnect();}}
  },30000);
  async function setup(){
    const f=fixture();
    users.push(f.order.userId);orders.push(f.order.id);
    await db.user.create({data:{id:f.order.userId,username:f.order.userId,dateOfBirth:new Date('1990-01-01')}});
    await db.wallet.create({data:{userId:f.order.userId,coinBalance:1000,earningsBalance:0}});
    await db.purchaseOrder.create({data:{...f.order}});
    await db.shopCardCheckout.create({data:{...f.card,expiresAt:new Date(Date.now()+60000)}});
    return f;
  }
  const observe=(f:ReturnType<typeof fixture>)=>observeStripeSandboxCoinOrder(db,ledger.schema,f.order.id,f.read);
  test('concurrent duplicate observation deduplicates; a later lost dispute appends immutable evidence with no balance or funding change',async()=>{
    const f=await setup();
    const results=await Promise.all([observe(f),observe(f)]);
    expect(results.map(r=>r.replayed).sort()).toEqual([false,true]);
    f.refund();f.dispute();
    expect((await observe(f)).evidence).toMatchObject({status:'REVIEW_REQUIRED',lostDisputeCents:600,cashEligibleCents:0});
    const rows=await db.$queryRaw<{status:string;cash:bigint}[]>`SELECT status,cash_eligible_cents AS cash
      FROM ${locking.table('stripe_sandbox_observation')} WHERE order_id=${f.order.id} ORDER BY created_at`;
    expect(rows).toEqual([{status:'SANDBOX_BALANCE_AVAILABLE',cash:BigInt(0)},{status:'REVIEW_REQUIRED',cash:BigInt(0)}]);
    await expect(db.$executeRaw`DELETE FROM ${locking.table('stripe_sandbox_observation')} WHERE order_id=${f.order.id}`).rejects.toThrow();
    expect(await db.wallet.findUniqueOrThrow({where:{userId:f.order.userId}})).toMatchObject({coinBalance:1000,earningsBalance:0});
    expect(await ledger.inspect(f.order.userId)).toMatchObject({coins:0,backing:0,recorded:0,held:0});
  },30000);
  test('stores converted sandbox balance as explicit AUD evidence without changing wallet or funding',async()=>{
    const f=await setup();
    Object.assign(f.objects[f.path.balance],{currency:'aud',amount:1536,fee:390,net:1146,
      exchange_rate:1.5356,status:'pending'});
    const first=await observe(f),second=await observe(f);
    expect(first.evidence).toMatchObject({purchaseCurrency:'USD',grossCents:1000,settlementCurrency:'AUD',
      settlementGrossMinor:1536,settlementFeeMinor:390,settlementNetMinor:1146,
      status:'SANDBOX_BALANCE_PENDING',cashEligibleCents:0});
    expect(first.replayed).toBe(false);expect(second.replayed).toBe(true);
    const rows=await db.$queryRaw<{evidence:Record<string,unknown>;cash:bigint}[]>`SELECT evidence,cash_eligible_cents AS cash
      FROM ${locking.table('stripe_sandbox_observation')} WHERE order_id=${f.order.id}`;
    expect(rows).toHaveLength(1);
    expect(rows[0].evidence).toMatchObject({version:2,purchaseCurrency:'USD',settlementCurrency:'AUD',
      settlementGrossMinor:1536,settlementFeeMinor:390,settlementNetMinor:1146});
    expect(rows[0].cash).toBe(BigInt(0));
    expect(await db.wallet.findUniqueOrThrow({where:{userId:f.order.userId}})).toMatchObject({coinBalance:1000,earningsBalance:0});
    expect(await ledger.inspect(f.order.userId)).toMatchObject({coins:0,backing:0,recorded:0,held:0});
  },30000);
  test('rejects changed local order and reused provider charge binding',async()=>{
    const f=await setup();
    await expect(observeStripeSandboxCoinOrder(db,ledger.schema,f.order.id,async(order,card)=>{
      const evidence=await f.read(order,card);
      await db.purchaseOrder.update({where:{id:f.order.id},data:{refundedAt:new Date()}});
      return evidence;
    })).rejects.toThrow(/changed during observation/);
    const rows=await db.$queryRaw<{count:bigint}[]>`SELECT count(*) AS count FROM ${locking.table('stripe_sandbox_observation')} WHERE order_id=${f.order.id}`;
    expect(rows[0].count).toBe(BigInt(0));
    await db.purchaseOrder.update({where:{id:f.order.id},data:{refundedAt:null}});
    await observe(f);
    const other=await setup();
    // Inject a synthetically re-fingerprinted observation at the test-only
    // boundary to exercise the DB uniqueness fence independently of HTTP.
    const shared=await f.read(f.order,f.card);
    await expect(observeStripeSandboxCoinOrder(db,ledger.schema,other.order.id,async(order,card)=>{
      const report=await other.read(order,card);
      const {fingerprint,observedAt,...payload}=report;
      const next={...payload,chargeId:shared.chargeId,balanceTransactionId:shared.balanceTransactionId};
      return {...next,observedAt,fingerprint:createHash('sha256').update(JSON.stringify(next)).digest('hex')};
    })).rejects.toThrow(/duplicate|unique|23505/i);
    expect(await db.wallet.findUniqueOrThrow({where:{userId:other.order.userId}})).toMatchObject({coinBalance:1000,earningsBalance:0});
  },30000);
});
