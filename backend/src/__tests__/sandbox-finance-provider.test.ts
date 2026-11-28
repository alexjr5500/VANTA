import { createHmac } from 'crypto';
import { financeSandboxEnabled,assertPaystackSandbox,assertWiseSandbox,validateRecurringPlan,validateSubscription,validateRefund,validateDispute,validateWiseRecipient,validateWiseTransfer,signedSandboxEvent,createWiseDraft,submitSandboxRefund,verifySandboxRenewal } from '../services/sandbox-finance-provider.service';
const operationId='54a6bc09-cef9-49a8-9041-f1f0c654cd88';
const quoteId='8fa9be20-ba43-4b15-abbb-9424e1481050';
const originalEnv={...process.env};
const originalFetch=global.fetch;
beforeEach(()=>{
 process.env={...originalEnv,NODE_ENV:'test',VANTA_COIN_PAYMENT_MODE:'test',VANTA_SHOP_SANDBOX_ENABLED:'true',VANTA_FINANCE_SANDBOX_LIFECYCLE_ENABLED:'true',VANTA_PAYSTACK_MODE:'test',VANTA_PAYSTACK_SECRET_KEY:'sk_test_fixture',VANTA_WISE_SANDBOX_ENABLED:'true',VANTA_WISE_SANDBOX_PROFILE_ID:'100',VANTA_WISE_SANDBOX_TOKEN:'fixture'};
 delete process.env.VANTA_FINANCE_EMERGENCY_HALT;
 global.fetch=jest.fn();
});
afterEach(()=>{process.env={...originalEnv};global.fetch=originalFetch;});
test('production and emergency halt refuse every new operation',async()=>{
 expect(financeSandboxEnabled()).toBe(true);
 process.env.NODE_ENV='production';
 expect(financeSandboxEnabled()).toBe(false);
 expect(()=>assertPaystackSandbox()).toThrow();expect(()=>assertWiseSandbox()).toThrow();
 await expect(createWiseDraft({recipientId:2,quoteId,operationId,target:'EUR'})).rejects.toThrow();
 expect(global.fetch).not.toHaveBeenCalled();
 process.env.NODE_ENV='test';process.env.VANTA_FINANCE_EMERGENCY_HALT='true';
 expect(financeSandboxEnabled()).toBe(false);
});
test('reject live keys even in sandbox',()=>{
 process.env.VANTA_PAYSTACK_MODE='live';process.env.VANTA_PAYSTACK_SECRET_KEY='sk_live_fixture';
 expect(()=>assertPaystackSandbox()).toThrow();
});
test('bind recurring plan to exact catalog price, interval and test domain',()=>{
 const plan={domain:'test',plan_code:'PLN_example',currency:'USD',amount:199,interval:'monthly'};
 expect(validateRecurringPlan(plan,'plan_blue_1month','PLN_example').amountCents).toBe(199);
 for(const patch of [{domain:'live'},{amount:200},{interval:'annually'},{currency:'NGN'}])expect(()=>validateRecurringPlan({...plan,...patch},'plan_blue_1month','PLN_example')).toThrow();
});
test('subscription state is not payment proof; account and plan must match',()=>{
 const data={domain:'test',subscription_code:'SUB_example',plan:{plan_code:'PLN_example'},customer:{email:'test@example.test'},amount:199,status:'active'};
 expect(validateSubscription(data,'SUB_example','PLN_example','test@example.test',199).status).toBe('active');
 expect(()=>validateSubscription(data,'SUB_example','PLN_example','other@example.test',199)).toThrow();
});
test('signed sandbox webhook rejects tampering and live events',()=>{
 const raw=JSON.stringify({event:'invoice.update',data:{domain:'test'}});
 const sig=createHmac('sha512','sk_test_fixture').update(raw).digest('hex');
 expect(signedSandboxEvent(raw,sig).event).toBe('invoice.update');
 expect(()=>signedSandboxEvent(raw+' ',sig)).toThrow();
 const live=JSON.stringify({event:'invoice.update',data:{domain:'live'}});
 expect(()=>signedSandboxEvent(live,createHmac('sha512','sk_test_fixture').update(live).digest('hex'))).toThrow();
});
test('unpaid renewal never reaches provider or grants evidence',async()=>{
 await expect(verifySandboxRenewal({event:'invoice.update',data:{domain:'test',paid:false}},{subscriptionCode:'SUB_example',planCode:'PLN_example',email:'test@example.test',amountCents:199})).rejects.toThrow();
 expect(global.fetch).not.toHaveBeenCalled();
});
test('refund binds original transaction, exact cents and domain',()=>{
 const data={id:7,transaction:8,domain:'test',currency:'USD',amount:100,status:'pending'};
 expect(validateRefund(data,'8',100)).toMatchObject({providerId:'7',status:'pending'});
 expect(()=>validateRefund(data,'9',100)).toThrow();
 expect(()=>validateRefund(data,'8',200)).toThrow();
 expect(()=>validateRefund({...data,domain:'live'},'8',100)).toThrow();
});
test('over-refund rejected before network',async()=>{
 await expect(submitSandboxRefund({orderId:'x',reference:'vanta-test-123',email:'test@example.test',product:'coins',amountCents:100,providerPaymentId:'8'},101,operationId)).rejects.toThrow();
 expect(global.fetch).not.toHaveBeenCalled();
});
test('dispute cannot be attached to a different transaction',()=>{
 const d={id:1,domain:'test',status:'pending',transaction:{id:8,domain:'test',currency:'USD'}};
 expect(validateDispute(d,'8').providerId).toBe('1');
 expect(()=>validateDispute(d,'9')).toThrow();
});
test('Wise recipient must belong to sandbox profile and target currency',()=>{
 const r={id:2,currency:'EUR',profile:100,active:true};
 expect(validateWiseRecipient(r,2,'EUR',100).recipientId).toBe(2);
 expect(()=>validateWiseRecipient(r,2,'GBP',100)).toThrow();
 expect(()=>validateWiseRecipient(r,2,'EUR',101)).toThrow();
});
test('Wise draft uses sandbox URL and durable customer transaction ID; never funds',async()=>{
 const expected={recipientId:2,quoteId,operationId,target:'EUR'};
 const response={id:3,targetAccount:2,quoteUuid:quoteId,customerTransactionId:operationId,sourceCurrency:'USD',targetCurrency:'EUR',status:'incoming_payment_waiting'};
 (global.fetch as jest.Mock).mockResolvedValue({ok:true,json:async()=>response});
 await expect(createWiseDraft(expected)).resolves.toEqual({providerId:'3',status:'incoming_payment_waiting'});
 expect(global.fetch).toHaveBeenCalledTimes(1);
 const [url,request]=(global.fetch as jest.Mock).mock.calls[0];
 expect(url).toBe('https://api.wise-sandbox.com/2026Q4/transfers');
 expect(JSON.parse(request.body).customerTransactionId).toBe(operationId);
 expect(()=>validateWiseTransfer({...response,targetAccount:5},expected)).toThrow();
 expect(()=>validateWiseTransfer({...response,customerTransactionId:quoteId},expected)).toThrow();
});
