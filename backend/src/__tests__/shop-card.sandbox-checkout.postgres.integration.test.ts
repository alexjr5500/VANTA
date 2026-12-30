/** Service-level rehearsal with real disposable Prisma/PostgreSQL, entirely mocked
 * Stripe transport. Never use a provider credential or call the Stripe network. */
import { PrismaClient } from '@prisma/client';
let mockDb: PrismaClient;
let mockPaid = false;
let mockMetadata: Record<string,string>;
let mockReference: string;
const mockSessionId = 'cs_test_synthetic_checkout_qa';
const mockCreate = jest.fn(async (input: any) => {
  mockMetadata = input.metadata;
  mockReference = input.client_reference_id;
  return {id: mockSessionId, livemode: false, mode:'payment', status:'open', payment_status:'unpaid',
    currency:'usd', amount_total:100, client_reference_id:mockReference, metadata:mockMetadata,
    url:'https://checkout.stripe.com/c/session/opaque-synthetic-fixture#synthetic'};
});
const mockRetrieve = jest.fn(async () => {
  const base = {id: mockSessionId, livemode: false, mode: 'payment', status: mockPaid ? 'complete' : 'open',
    payment_status: mockPaid ? 'paid' : 'unpaid', currency: 'usd', amount_total: 100,
    client_reference_id: mockReference, metadata: mockMetadata};
  return mockPaid ? {...base,payment_intent:{ id:'pi_synthetic',livemode:false,status:'succeeded',currency:'usd',
    amount:100,amount_received:100,metadata:{vantaOrderId:mockMetadata.vantaOrderId,vantaCheckoutId:mockMetadata.vantaCheckoutId},
    latest_charge:{livemode:false,paid:true,captured:true,refunded:false,amount_refunded:0,disputed:false,amount:100,currency:'usd'}
  }} : {...base,payment_intent:null};
});
jest.mock('stripe', () => jest.fn().mockImplementation(() => ({ checkout: { sessions: { create: mockCreate, retrieve: mockRetrieve } } })));
jest.mock('../prisma', () => ({ get prisma() { return mockDb; } }));
jest.mock('../services/notification.service', () => ({ notificationService: { createNotification: jest.fn().mockResolvedValue({}) } }));
jest.mock('../services/blockchain-verifier.service', () => ({ blockchainTxVerifier: { verifyTransaction: jest.fn() } }));
jest.mock('../services/email.service', () => ({ emailService: {} }));
jest.mock('../services/verification-payment.service', () => ({ verificationPaymentService: {} }));
import { createShopCardCheckout, checkShopCardCheckout, stripeTestCheckoutUrlRejection, isStripeTestCheckoutUrl } from '../services/shop-card.service';
import { createStripeSandboxEvidenceReader } from '../services/funding-stripe-evidence.candidate';

const writer = 'postgresql://test:test@127.0.0.1:5432/vanta_stripe_checkout_qa';
const reader = 'postgresql://stripeqa_reader:stripeqa_reader@127.0.0.1:5432/vanta_stripe_checkout_qa';
const payer = 'vanta_stripe_sandbox_qa_payer';
const isRehearsal = process.env.VANTA_CI_STRIPE_CHECKOUT_REHEARSAL === 'yes';
(isRehearsal ? describe : describe.skip)('real checkout and wallet service with synthetic Stripe transport and fresh schema', () => {
  const before = {...process.env};
  beforeAll(async()=>{
    if (process.env.GITHUB_ACTIONS !== 'true' || process.env.RUNNER_ENVIRONMENT !== 'github-hosted' ||
      process.env.GITHUB_REPOSITORY !== 'alexjr5500/VANTA' || process.env.NODE_ENV !== 'test' ||
      process.env.VANTA_CI_STRIPE_CHECKOUT_QA !== 'yes' || process.env.DATABASE_URL !== writer ||
      process.env.VANTA_STRIPE_CHECKOUT_TEST_KEY || process.env.VANTA_STRIPE_RECONCILIATION_TEST_KEY ||
      process.env.VANTA_SHOP_STRIPE_SECRET_KEY || process.env.VANTA_SHOP_STRIPE_WEBHOOK_SECRET)
      throw new Error('Synthetic checkout rehearsal requires fresh hosted CI without provider credentials');
    mockDb = new PrismaClient({datasources:{db:{url:writer}},log:[]});
    const [identity] = await mockDb.$queryRaw<{name:string}[]>`SELECT current_database() AS name`;
    if(identity.name !== 'vanta_stripe_checkout_qa') throw new Error('Wrong disposable database');
    Object.assign(process.env,{VANTA_SHOP_SANDBOX_ENABLED:'true',VANTA_COIN_PAYMENT_MODE:'test',
      VANTA_SHOP_CARD_TEST_ENABLED:'true',VANTA_MONETIZATION_PAUSED:'false',
      VANTA_SHOP_STRIPE_SECRET_KEY:['rk','test','syntheticCheckoutKey123'].join('_'),
      VANTA_SHOP_STRIPE_WEBHOOK_SECRET:'whsec_'+'x'.repeat(24),APP_PUBLIC_URL:'http://localhost:3000'});
  },30000);
  afterAll(async()=>{
    try { if(mockDb) await mockDb.$disconnect(); } finally { process.env={...before}; }
    // Keep the synthetic fixture until the reader check completes. Whole DB is destroyed with its CI service.
  });
  test('actual create/status/fulfill/replay and read-only collector binding on one seeded test wallet', async()=>{
    expect(await mockDb.user.count()).toBe(1);
    expect(await mockDb.purchaseOrder.count()).toBe(0);
    const created = await createShopCardCheckout(payer,{product:'coins',packageId:'pkg_starter'});
    expect(created).toMatchObject({mode:'card-test',amount:1,currency:'USD'});
    expect(mockCreate).toHaveBeenCalledTimes(1);
    expect(mockCreate.mock.calls[0][0]).toMatchObject({mode:'payment',payment_method_types:['card'],
      line_items:[{quantity:1,price_data:{currency:'usd',unit_amount:100}}]});
    expect(await checkShopCardCheckout(payer,created.orderId)).toEqual({success:false,status:'PENDING'});
    expect(await mockDb.wallet.findUniqueOrThrow({where:{userId:payer}})).toMatchObject({coinBalance:0,earningsBalance:0,totalCoinsPurchased:0});
    expect(await mockDb.walletTransaction.count()).toBe(0);
    mockPaid=true;
    expect(await checkShopCardCheckout(payer,created.orderId)).toMatchObject({success:true,status:'COMPLETED',coins:100});
    const replays=await Promise.all([checkShopCardCheckout(payer,created.orderId),checkShopCardCheckout(payer,created.orderId)]);
    expect(replays).toEqual([expect.objectContaining({success:true,status:'COMPLETED'}),expect.objectContaining({success:true,status:'COMPLETED'})]);
    expect(mockCreate).toHaveBeenCalledTimes(1);
    expect(mockRetrieve).toHaveBeenCalledTimes(2);

    const db=new PrismaClient({datasources:{db:{url:reader}},log:[]});
    try{
      const observed=await db.$transaction(async tx=>{
        await tx.$executeRaw`SET TRANSACTION READ ONLY`;
        const {assertFixture}=require('../../scripts/stripe-sandbox-checkout-qa.cjs');
        expect(await assertFixture(tx,true)).toBe(created.orderId);
        const order=await tx.purchaseOrder.findUniqueOrThrow({where:{id:created.orderId}});
        const card=await tx.shopCardCheckout.findUniqueOrThrow({where:{orderId:order.id}});
        expect(await tx.wallet.findUniqueOrThrow({where:{userId:payer}})).toMatchObject({coinBalance:100,totalCoinsPurchased:100,earningsBalance:0,bonusCoins:0});
        expect(await tx.walletTransaction.findMany()).toEqual([expect.objectContaining({reference:order.id,type:'PURCHASE',currency:'VANTA',amount:100,fee:0,balanceBefore:0,balance:100,status:'COMPLETED'})]);
        expect(await tx.walletAuditLog.count({where:{action:'COIN_PURCHASE_COMPLETED'}})).toBe(1);
        return {order,card};
      });
      const account='acct_synthetic_checkout_qa';
      const intentId=observed.card.paymentIntentId!;
      const chargeId='ch_synthetic', balanceId='txn_synthetic';
      const metadata={vantaOrderId:observed.order.id,vantaCheckoutId:observed.card.id};
      const objects: Record<string,unknown>={
        '/v1/account':{object:'account',id:account},
        ['/v1/checkout/sessions/'+mockSessionId]:{object:'checkout.session',id:mockSessionId,livemode:false,
          mode:'payment',status:'complete',payment_status:'paid',currency:'usd',amount_total:100,
          client_reference_id:observed.card.id,metadata:{...metadata,product:'coins'},payment_intent:intentId},
        ['/v1/payment_intents/'+intentId]:{object:'payment_intent',id:intentId,livemode:false,status:'succeeded',
          currency:'usd',amount:100,amount_received:100,metadata,latest_charge:chargeId},
        ['/v1/charges/'+chargeId]:{object:'charge',id:chargeId,payment_intent:intentId,balance_transaction:balanceId,
          livemode:false,paid:true,captured:true,status:'succeeded',currency:'usd',amount:100,amount_captured:100,
          amount_refunded:0,refunded:false,disputed:false,payment_method_details:{type:'card'}},
        ['/v1/balance_transactions/'+balanceId]:{object:'balance_transaction',id:balanceId,source:chargeId,currency:'usd',amount:100,
          type:'charge',reporting_category:'charge',exchange_rate:null,fee:33,net:67,available_on:Math.floor(Date.now()/1000)+100000,status:'pending'},
        '/v1/refunds':{object:'list',has_more:false,data:[]},'/v1/disputes':{object:'list',has_more:false,data:[]}
      };
      const fetcher:typeof fetch=async(input,options)=>{
        const url=new URL(String(input));
        expect(url.origin).toBe('https://api.stripe.com');
        expect(options?.method).toBe('GET');
        if(!Object.hasOwn(objects,url.pathname))throw new Error('Unexpected synthetic GET');
        return Response.json(objects[url.pathname]);
      };
      const verify=createStripeSandboxEvidenceReader(['rk','test','syntheticReadonlyQA123'].join('_'),account,fetcher);
      const usd=await verify(observed.order,observed.card);
      expect(usd).toMatchObject({version:2,purchaseCurrency:'USD',grossCents:100,
        settlementCurrency:'USD',settlementGrossMinor:100,settlementFeeMinor:33,settlementNetMinor:67,
        settlementExchangeRate:null,status:'SANDBOX_BALANCE_PENDING',cashEligibleCents:0});
      // Repeat the same read-only order binding with the observed sandbox FX
      // amounts, using only mocked Stripe transport and the same USD test order.
      const balance=objects['/v1/balance_transactions/'+balanceId] as Record<string,unknown>;
      Object.assign(balance,{currency:'aud',amount:154,fee:39,net:115,exchange_rate:1.5356,balance_type:'payments'});
      const aud=await verify(observed.order,observed.card);
      expect(aud).toMatchObject({version:2,purchaseCurrency:'USD',grossCents:100,
        settlementCurrency:'AUD',settlementGrossMinor:154,settlementFeeMinor:39,settlementNetMinor:115,
        settlementExchangeRate:1.5356,status:'SANDBOX_BALANCE_PENDING',cashEligibleCents:0});
      const {assertEvidenceSummary,assertFixture}=require('../../scripts/stripe-sandbox-checkout-qa.cjs');
      expect(()=>assertEvidenceSummary({...usd,refundCents:usd.successfulRefundCents})).not.toThrow();
      expect(()=>assertEvidenceSummary({...aud,refundCents:aud.successfulRefundCents})).not.toThrow();
      expect(await db.$transaction(async tx=>{
        await tx.$executeRaw`SET TRANSACTION READ ONLY`;
        return assertFixture(tx,true);
      })).toBe(created.orderId);
      await expect(db.wallet.update({where:{userId:payer},data:{coinBalance:999}})).rejects.toThrow();
    }finally{await db.$disconnect();}
  },30000);
});

test('opaque Stripe URL formats stay accepted while rejecting invalid origins, credentials and explicit live links',()=> {
  const canonical='https://checkout.stripe.com/c/pay/cs_test_fixture#synthetic';
  const opaque='https://checkout.stripe.com/c/session/opaque-synthetic-fixture#synthetic';
  for (const url of [canonical,opaque,'https://checkout.stripe.com/pay/cs_test_fixture']) {
    expect(isStripeTestCheckoutUrl(url)).toBe(true);
    expect(stripeTestCheckoutUrlRejection(url)).toBeNull();
  }
  for (const [url,reason] of [
    [null,'URL_MISSING'], ['not-a-url','URL_NOT_HTTPS'],
    ['http://checkout.stripe.com/c/pay/cs_test_fixture','URL_NOT_HTTPS'],
    ['https://example.com/c/pay/cs_test_fixture','URL_HOST_MISMATCH'],
    ['https://username@checkout.stripe.com/c/pay/cs_test_fixture','URL_AUTHORITY_INVALID'],
    ['https://checkout.stripe.com/c/pay/cs_live_fixture','URL_LIVE_MARKER'],
    ['https://checkout.stripe.com/','URL_EMPTY_ROUTE'],
  ]) {
    expect(isStripeTestCheckoutUrl(url)).toBe(false);
    expect(stripeTestCheckoutUrlRejection(url)).toBe(reason);
  }
});
