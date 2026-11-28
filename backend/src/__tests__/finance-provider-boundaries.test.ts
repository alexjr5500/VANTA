import { assertFinanceAmounts,financeLimits } from '../services/finance-admission.service';
import { validatePaystackPayment,validPaystackCheckoutUrl,verifyPaystackSignature } from '../services/paystack-provider.service';
import { validateWiseQuote } from '../services/wise-payout-quote.service';
import { createHmac } from 'crypto';
describe('Finance controls and provider evidence',()=>{
 test('enforces per-order, per-user, global and open-invoice caps',()=>{
  const limits={perOrder:1000,daily:2000,globalDaily:5000,pending:2};
  expect(()=>assertFinanceAmounts(1000,{userCents:1000,globalCents:4000,open:1},limits)).not.toThrow();
  for(const usage of [{userCents:1001,globalCents:4000,open:1},{userCents:1000,globalCents:4001,open:1},{userCents:0,globalCents:0,open:2}])expect(()=>assertFinanceAmounts(1000,usage,limits)).toThrow();
  expect(()=>assertFinanceAmounts(1001,{userCents:0,globalCents:0,open:0},limits)).toThrow();
 });
 test('emergency halt always disables new admissions',()=>{const old=process.env.VANTA_FINANCE_EMERGENCY_HALT;try{process.env.VANTA_FINANCE_EMERGENCY_HALT='true';expect(financeLimits()).toBeNull();}finally{if(old===undefined)delete process.env.VANTA_FINANCE_EMERGENCY_HALT;else process.env.VANTA_FINANCE_EMERGENCY_HALT=old;}});
 const intent={reference:'vanta-test-1234',amountCents:500,email:'buyer@example.test',product:'coins' as const,orderId:'order-1'};
 const payment={domain:'test',status:'success',reference:intent.reference,currency:'USD',amount:500,channel:'card',customer:{email:intent.email},id:123,metadata:{vantaOrderId:intent.orderId,product:intent.product},paid_at:new Date().toISOString()};
 test('card verification rejects currency, account, amount, environment and order mismatches',()=>{
  expect(validatePaystackPayment(payment,intent,'test').providerPaymentId).toBe('123');
  for(const patch of [{currency:'NGN'},{amount:1},{domain:'live'},{customer:{email:'other@example.test'}},{metadata:{}},{status:'failed'}])expect(()=>validatePaystackPayment({...payment,...patch},intent,'test')).toThrow();
  expect(validPaystackCheckoutUrl('https://checkout.paystack.com/abc')).toBe(true);expect(validPaystackCheckoutUrl('https://checkout.paystack.com.evil.test/abc')).toBe(false);
  const raw='{"event":"charge.success"}',secret='fixture-secret';expect(verifyPaystackSignature(raw,createHmac('sha512',secret).update(raw).digest('hex'),secret)).toBe(true);expect(verifyPaystackSignature(raw,'0'.repeat(128),secret)).toBe(false);
 });
 test('fiat quote has explicit source, destination, fees and no funded status',()=>{
  const quote={id:'quote-fixture',sourceCurrency:'USD',targetCurrency:'EUR',rate:0.9,rateExpirationTime:new Date(Date.now()+60000).toISOString(),paymentOptions:[{disabled:false,payIn:'BALANCE',payOut:'BANK_TRANSFER',sourceAmount:20,targetAmount:17,fee:{total:1}}]};
  expect(validateWiseQuote(quote,2000,'EUR')).toMatchObject({funded:false,mode:'sandbox',fee:1});
  expect(()=>validateWiseQuote(quote,2000,'GBP')).toThrow();expect(()=>validateWiseQuote({...quote,rateExpirationTime:new Date(0).toISOString()},2000,'EUR')).toThrow();
 });
});
