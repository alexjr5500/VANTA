const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { sanitizedCheckoutFailure, sanitizedEvidenceFailure, assertEvidenceSummary, assertRunner, assertSeparateKey, assertVerifiedReadKey, assertWallet, assertOrder, assertPurchaseLedger,
  WRITE_URL, READ_URL, PAYER, PACKAGE, BRANCH, MODE, CHECKOUT_KEY, READ_KEY, ACCOUNT } = require('./stripe-sandbox-checkout-qa.cjs');
const rkey = ['rk','test','syntheticReadQA123456'].join('_');
const ckey = ['rk','test','syntheticCheckoutQA123456'].join('_');
const fingerprint = createHash('sha256').update(rkey).digest('hex');
const base = {
  GITHUB_ACTIONS:'true', RUNNER_ENVIRONMENT:'github-hosted', GITHUB_REPOSITORY:'alexjr5500/VANTA',
  NODE_ENV:'test', GITHUB_REF:BRANCH, GITHUB_EVENT_NAME:'push', [MODE]:'yes',
  VANTA_FINANCE_SANDBOX_APPROVED:'true', VANTA_STRIPE_SANDBOX_CHECKOUT_APPROVED:'true',
};
test('phases isolate keys and database roles; no provider credential during fixture preparation',()=>{
  assert.doesNotThrow(()=>assertRunner({...base,DATABASE_URL:WRITE_URL},'prepare'));
  assert.doesNotThrow(()=>assertRunner({...base,[READ_KEY]:rkey,[ACCOUNT]:'acct_SyntheticQA'},'read-preflight'));
  assert.doesNotThrow(()=>assertRunner({...base,DATABASE_URL:WRITE_URL,[CHECKOUT_KEY]:ckey,[ACCOUNT]:'acct_SyntheticQA'},'checkout'));
  assert.doesNotThrow(()=>assertRunner({...base,VANTA_FINANCE_SANDBOX_DATABASE_URL:READ_URL,[READ_KEY]:rkey,[ACCOUNT]:'acct_SyntheticQA'},'evidence'));
  assert.throws(()=>assertRunner({...base,DATABASE_URL:WRITE_URL,[READ_KEY]:rkey},'checkout'),/Unexpected credentials/);
  assert.throws(()=>assertRunner({...base,DATABASE_URL:WRITE_URL,[CHECKOUT_KEY]:ckey},'prepare'),/Unexpected credentials/);
  assert.throws(()=>assertRunner({...base,VANTA_FINANCE_SANDBOX_DATABASE_URL:READ_URL,[CHECKOUT_KEY]:ckey},'evidence'),/Unexpected credentials/);
  assert.throws(()=>assertRunner({...base,DATABASE_URL:WRITE_URL,VANTA_FINANCE_SANDBOX_DATABASE_URL:READ_URL},'evidence'),/read-only database/);
  assert.throws(()=>assertRunner({...base,DATABASE_URL:WRITE_URL},'read-preflight'),/may not connect/);
});
test('refuses wrong repository, non-hosted or production environment, debug, unapproved or wrong branch',()=>{
  for(const patch of [{GITHUB_REPOSITORY:'other/repo'},{GITHUB_ACTIONS:'false'},{RUNNER_ENVIRONMENT:'self-hosted'},{NODE_ENV:'production'},{RUNNER_DEBUG:'1'},{GITHUB_REF:'refs/heads/main'},{GITHUB_EVENT_NAME:'pull_request'},{VANTA_FINANCE_SANDBOX_APPROVED:'false'},{VANTA_STRIPE_SANDBOX_CHECKOUT_APPROVED:''}]) {
    assert.throws(()=>assertRunner({...base,DATABASE_URL:WRITE_URL,...patch},'checkout'),/required|allowed/);
  }
  for(const url of ['postgresql://test:test@db.internal:5432/vanta_stripe_checkout_qa',
    'postgresql://test:test@127.0.0.1:5432/vanta_live_ci',READ_URL,WRITE_URL+'?schema=other']) {
    assert.throws(()=>assertRunner({...base,DATABASE_URL:url},'prepare'),/Exact disposable writer/);
  }
});
test('requires two distinct restricted sandbox keys and the same verified reconciliation key',()=>{
  assert.doesNotThrow(()=>assertSeparateKey(ckey,fingerprint));
  assert.throws(()=>assertSeparateKey(rkey,fingerprint),/must be different/);
  for(const key of [undefined,['sk','test','syntheticBroad123456'].join('_'),['rk','live','syntheticLive123456'].join('_')]) {
    assert.throws(()=>assertSeparateKey(key,fingerprint),/Restricted test/);
  }
  assert.throws(()=>assertSeparateKey(ckey,'malformed'),/Restricted test/);
  assert.doesNotThrow(()=>assertVerifiedReadKey(rkey,fingerprint));
  assert.throws(()=>assertVerifiedReadKey(ckey,fingerprint),/differs/);
});
const date=new Date('2026-12-01T00:00:00Z');
const initialWallet={id:'wallet_fixture',userId:PAYER,coinBalance:0,totalCoinsPurchased:0,earningsBalance:0,lifetimeEarnings:0,
  bonusCoins:0,lockedCoins:0,totalWithdrawn:0,totalCoinsReceived:0,totalCoinsSent:0,isFrozen:false};
const completedWallet={...initialWallet,coinBalance:100,totalCoinsPurchased:100};
const initialOrder={id:'ord_fixture',userId:PAYER,recipientUserId:null,packageId:PACKAGE,coins:100,amount:1,currency:'USD',
  provider:'stripe',paymentMethod:'stripe-card',paymentMode:'test',status:'PENDING',providerOrderId:null,providerReference:null,confirmedAt:null,refundedAt:null};
const initialCard={orderId:initialOrder.id,payerId:PAYER,product:'coins',amountCents:100,sessionId:'cs_test_fixture',paymentIntentId:null,paidAt:null,settledAt:null};
const completedOrder={...initialOrder,status:'COMPLETED',providerOrderId:'test:'+initialOrder.id,confirmedAt:date};
const completedCard={...initialCard,paymentIntentId:'pi_fixture',paidAt:date,settledAt:date};
test('zero prepayment balance, exact completed test coins and no bonuses, earnings or withdrawals',()=>{
  assert.doesNotThrow(()=>assertWallet(initialWallet,0));
  assert.doesNotThrow(()=>assertWallet(completedWallet,100));
  for(const patch of [{coinBalance:101},{totalCoinsPurchased:200},{earningsBalance:1},{lifetimeEarnings:1},{bonusCoins:1},{lockedCoins:1},{totalWithdrawn:1},{isFrozen:true}]) {
    assert.throws(()=>assertWallet({...completedWallet,...patch},100),/Unexpected sandbox wallet/);
  }
});
test('validates pending and completed checkout binding and rejects incorrect provider scope, amount or timestamps',()=>{
  assert.doesNotThrow(()=>assertOrder(initialOrder,initialCard,false));
  assert.doesNotThrow(()=>assertOrder(completedOrder,completedCard,true));
  for(const patch of [{paymentMode:'live'},{coins:101},{amount:0.99},{recipientUserId:'wrong'},{currency:'NGN'}]) {
    assert.throws(()=>assertOrder({...completedOrder,...patch},completedCard,true),/binding mismatch/);
  }
  assert.throws(()=>assertOrder(completedOrder,{...completedCard,sessionId:'cs_live_fixture'},true),/binding mismatch/);
  assert.throws(()=>assertOrder(completedOrder,{...completedCard,paidAt:new Date(date.getTime()+1)},true),/proof missing/);
  assert.throws(()=>assertOrder(completedOrder,{...completedCard,settledAt:null},true),/proof missing/);
  assert.throws(()=>assertOrder(initialOrder,{...initialCard,paidAt:date},false),/prematurely credited/);
});
test('requires exactly one canonical purchase ledger movement and matching test metadata',()=>{
  const row={walletId:completedWallet.id,userId:PAYER,reference:completedOrder.id,type:'PURCHASE',
    currency:'VANTA',amount:100,fee:0,balanceBefore:0,balance:100,status:'COMPLETED',
    metadata:JSON.stringify({paymentMethod:'stripe-card',provider:'stripe',mode:'test',providerOrderId:completedOrder.providerOrderId})};
  assert.doesNotThrow(()=>assertPurchaseLedger([row],completedOrder,completedWallet));
  for(const rows of [[],[row,row],[{...row,amount:99}],[{...row,fee:1}],[{...row,currency:'USD'}],[{...row,metadata:'bad'}]]) {
    assert.throws(()=>assertPurchaseLedger(rows,completedOrder,completedWallet),/ledger/);
  }
});

test('diagnostics report only fixed reason tokens, numeric HTTP status and allowlisted local errors',()=>{
  const stage='create Stripe test checkout';
  const reason=sanitizedCheckoutFailure(stage,{checkoutQaReason:'URL_LEGACY_TEST_PATH',message:'Unexpected provider session'});
  assert.match(reason,/URL_LEGACY_TEST_PATH/);
  assert.match(reason,/Unexpected provider session/);
  assert.match(sanitizedCheckoutFailure(stage,{checkoutQaReason:'SESSION_BINDING_MISMATCH'}),/SESSION_BINDING_MISMATCH/);
  assert.match(sanitizedCheckoutFailure(stage,{checkoutQaReason:'URL_LIVE_MARKER'}),/URL_LIVE_MARKER/);
  assert.match(sanitizedCheckoutFailure(stage,{statusCode:403,message:'secret private raw response'}),/HTTP 403/);
  assert.match(sanitizedCheckoutFailure(stage,{code:'P2002',message:'private DB error'}),/DB P2002/);
  assert.match(sanitizedCheckoutFailure(stage,{message:'Could not bind checkout session'}),/Could not bind checkout session/);
  const sensitive='sensitive-synthetic-url-and-key';
  const hidden=sanitizedCheckoutFailure(stage,{checkoutQaReason:sensitive,statusCode:sensitive,code:sensitive,message:sensitive});
  assert.equal(hidden.includes(sensitive),false);
  assert.equal(sanitizedCheckoutFailure(stage,{message:'Unexpected provider session '+sensitive}).includes(sensitive),false);
});

test('independent QA accepts USD or audited AUD evidence with exact amounts and no cash eligibility',()=>{
  const usd={version:2,provider:'stripe',mode:'test',status:'SANDBOX_BALANCE_PENDING',
    purchaseCurrency:'USD',grossCents:100,settlementCurrency:'USD',settlementGrossMinor:100,
    settlementFeeMinor:33,settlementNetMinor:67,settlementExchangeRate:null,refundCents:0,lostDisputeCents:0,cashEligibleCents:0};
  assert.doesNotThrow(()=>assertEvidenceSummary(usd));
  const aud={...usd,settlementCurrency:'AUD',settlementGrossMinor:154,settlementExchangeRate:1.5356,
    settlementFeeMinor:39,settlementNetMinor:115};
  assert.doesNotThrow(()=>assertEvidenceSummary(aud));
  assert.doesNotThrow(()=>assertEvidenceSummary({...aud,settlementExchangeRate:1.535,status:'SANDBOX_BALANCE_AVAILABLE'}));
  for(const bad of [{version:1},{purchaseCurrency:'AUD'},{grossCents:154},{settlementCurrency:'EUR'},
    {settlementCurrency:'USD'},{settlementGrossMinor:153,settlementNetMinor:114},
    {settlementExchangeRate:0},{settlementExchangeRate:null},{settlementExchangeRate:'1.5356'},
    {settlementFeeMinor:40},{settlementNetMinor:116},{cashEligibleCents:1},
    {status:'REVIEW_REQUIRED'},{refundCents:1},{lostDisputeCents:1},{mode:'live'}]){
    assert.throws(()=>assertEvidenceSummary({...aud,...bad}));
  }
  assert.throws(()=>assertEvidenceSummary({...usd,settlementExchangeRate:1}));
});
test('evidence failures expose only exact allowlisted reason tokens',()=>{
  assert.match(sanitizedEvidenceFailure('STRIPE_EVIDENCE_FX_AMOUNT_MISMATCH\n'),/STRIPE_EVIDENCE_FX_AMOUNT_MISMATCH/);
  assert.doesNotMatch(sanitizedEvidenceFailure('STRIPE_EVIDENCE_FX_AMOUNT_MISMATCH private-response'),/private-response|FX_AMOUNT/);
  assert.doesNotMatch(sanitizedEvidenceFailure('private-response'),/private-response/);
});
