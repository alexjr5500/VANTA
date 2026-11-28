import { randomUUID } from 'crypto';
import { shopSandboxEnabled } from '../config/shop-sandbox.config';
import { BADGE_PLAN_BY_ID } from '../config/verification-badge.config';
import { paystackMode, verifyPaystackSignature, validatePaystackPayment } from './paystack-provider.service';
import { wiseSandboxEnabled, validateWiseQuote } from './wise-payout-quote.service';

export function financeSandboxEnabled() {
  return process.env.NODE_ENV !== 'production' && shopSandboxEnabled() &&
    process.env.VANTA_FINANCE_SANDBOX_LIFECYCLE_ENABLED === 'true' &&
    process.env.VANTA_FINANCE_EMERGENCY_HALT !== 'true';
}
export function assertPaystackSandbox() {
  if (!financeSandboxEnabled() || paystackMode() !== 'test') throw new Error('Paystack sandbox unavailable');
}
export function assertWiseSandbox() {
  if (!financeSandboxEnabled() || !wiseSandboxEnabled()) throw new Error('Wise sandbox unavailable');
}
export function positiveId(value: unknown): number {
  if (typeof value === 'string' && !/^[1-9][0-9]{0,15}$/.test(value)) throw new Error('Invalid provider ID');
  if (typeof value !== 'string' && typeof value !== 'number') throw new Error('Invalid provider ID');
  const id = Number(value);
  if (!Number.isSafeInteger(id) || id <= 0) throw new Error('Invalid provider ID');
  return id;
}
export function uuid(value: unknown): string {
  if (typeof value !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)) throw new Error('Invalid operation reference');
  return value.toLowerCase();
}
function code(value: unknown, prefix: string): string {
  if (typeof value !== 'string' || !new RegExp('^'+prefix+'_[A-Za-z0-9]{1,100}$').test(value)) throw new Error('Invalid provider code');
  return value;
}
export function cents(value: unknown, max = 100000): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1 || value > max) throw new Error('Invalid amount');
  return value;
}
async function paystack(path: string, method: 'GET' | 'POST' | 'PUT' = 'GET', body?: object) {
  assertPaystackSandbox();
  const response = await fetch('https://api.paystack.co'+path, {
    method, redirect:'error', signal:AbortSignal.timeout(12000),
    headers:{Authorization:'Bearer '+process.env.VANTA_PAYSTACK_SECRET_KEY,'Content-Type':'application/json'},
    ...(body ? {body:JSON.stringify(body)} : {})
  });
  if (!response.ok) throw new Error('Paystack sandbox request failed');
  const result = await response.json();
  if (result.status !== true) throw new Error('Paystack sandbox response invalid');
  return result.data;
}
async function wise(path: string, method: 'GET' | 'POST' = 'GET', body?: object) {
  assertWiseSandbox();
  const response = await fetch('https://api.wise-sandbox.com/2026Q4'+path,{
    method,redirect:'error',signal:AbortSignal.timeout(12000),
    headers:{Authorization:'Bearer '+process.env.VANTA_WISE_SANDBOX_TOKEN,'Content-Type':'application/json','X-External-Correlation-Id':randomUUID()},
    ...(body ? {body:JSON.stringify(body)} : {})
  });
  if (!response.ok) throw new Error('Wise sandbox request failed');
  return response.json();
}
export function validateRecurringPlan(data: any, planId: string, planCode: string) {
  const plan = BADGE_PLAN_BY_ID.get(planId);
  const intervals: Record<number,string> = {1:'monthly',3:'quarterly',6:'biannually',12:'annually'};
  if (!plan || data?.domain !== 'test' || data.plan_code !== code(planCode,'PLN') ||
      data.currency !== 'USD' || data.amount !== Math.round(plan.priceUSD*100) ||
      data.interval !== intervals[plan.durationMonths]) throw new Error('Recurring plan mismatch');
  return {planId,planCode,amountCents:data.amount as number,interval:data.interval as string};
}
export async function fetchRecurringPlan(planId: string) {
  assertPaystackSandbox();
  if (!BADGE_PLAN_BY_ID.has(planId)) throw new Error('Invalid badge plan');
  const planCode = code(process.env['VANTA_PAYSTACK_TEST_'+planId.toUpperCase()],'PLN');
  return validateRecurringPlan(await paystack('/plan/'+planCode),planId,planCode);
}
type CheckoutProof = {orderId:string;reference:string;amountCents:number;email:string;product:'coins'|'badge';providerPaymentId:string};
export async function verifySandboxCard(checkout: CheckoutProof) {
  if (!/^[A-Za-z0-9.=-]{12,100}$/.test(checkout.reference)) throw new Error('Invalid payment reference');
  const data = await paystack('/transaction/verify/'+encodeURIComponent(checkout.reference));
  const proof = validatePaystackPayment(data,checkout,'test');
  if (proof.providerPaymentId !== checkout.providerPaymentId) throw new Error('Original payment mismatch');
  return data;
}
export async function createSandboxSubscription(checkout: CheckoutProof, planId: string, start: Date) {
  const plan = await fetchRecurringPlan(planId);
  const original = await verifySandboxCard(checkout);
  if (checkout.product !== 'badge' || checkout.amountCents !== plan.amountCents ||
      original.authorization?.reusable !== true || original.authorization?.channel !== 'card' ||
      !Number.isFinite(start.getTime()) || start.getTime() <= Date.now()) throw new Error('Recurring authorization unavailable');
  const data = await paystack('/subscription','POST',{
    customer:code(original.customer?.customer_code,'CUS'),plan:plan.planCode,
    authorization:code(original.authorization.authorization_code,'AUTH'),start_date:start.toISOString()
  });
  const subscriptionCode = code(data?.subscription_code,'SUB');
  return inspectSandboxSubscription(subscriptionCode,plan.planCode,checkout.email,plan.amountCents);
}
export function validateSubscription(data: any, subscriptionCode: string, planCode: string, email: string, amountCents: number) {
  if (data?.domain !== 'test' || data.subscription_code !== code(subscriptionCode,'SUB') ||
      data.plan?.plan_code !== code(planCode,'PLN') || data.customer?.email?.toLowerCase() !== email.toLowerCase() ||
      data.amount !== amountCents || !['active','non-renewing','attention','completed','cancelled','complete'].includes(data.status)) throw new Error('Subscription binding mismatch');
  return {subscriptionCode,status:data.status as string,nextPaymentDate:typeof data.next_payment_date==='string'?data.next_payment_date:null};
}
export async function inspectSandboxSubscription(subscriptionCode:string, planCode:string,email:string,amountCents:number) {
  return validateSubscription(await paystack('/subscription/'+code(subscriptionCode,'SUB')),subscriptionCode,planCode,email,amountCents);
}
export async function cancelSandboxSubscription(subscriptionCode:string,planCode:string,email:string,amountCents:number) {
  const data = await paystack('/subscription/'+code(subscriptionCode,'SUB'));
  const current = validateSubscription(data,subscriptionCode,planCode,email,amountCents);
  if (['non-renewing','cancelled','complete','completed'].includes(current.status)) return current;
  if (typeof data.email_token !== 'string' || !/^[A-Za-z0-9]{1,100}$/.test(data.email_token)) throw new Error('Cancellation token unavailable');
  await paystack('/subscription/disable','POST',{code:subscriptionCode,token:data.email_token});
  return inspectSandboxSubscription(subscriptionCode,planCode,email,amountCents);
}
export function signedSandboxEvent(raw:string, signature:unknown) {
  assertPaystackSandbox();
  if (typeof raw !== 'string' || raw.length > 256000 || !verifyPaystackSignature(raw,signature,process.env.VANTA_PAYSTACK_SECRET_KEY||'')) throw new Error('Invalid webhook signature');
  const event = JSON.parse(raw);
  if (typeof event.event !== 'string' || event.data?.domain !== 'test') throw new Error('Invalid sandbox event');
  return event;
}
export function validateRefund(data:any,paymentId:string,amountCents:number) {
  const transaction = typeof data?.transaction === 'object' ? data.transaction?.id : data?.transaction;
  if (data?.domain !== 'test' || positiveId(transaction) !== positiveId(paymentId) ||
      data.currency !== 'USD' || data.amount !== amountCents ||
      !['pending','processing','processed','failed','needs-attention'].includes(data.status)) throw new Error('Refund binding mismatch');
  return {providerId:String(positiveId(data.id)),status:data.status as string,amountCents};
}
export async function submitSandboxRefund(checkout:CheckoutProof,amountCents:number,operationId:string) {
  cents(amountCents,checkout.amountCents);
  await verifySandboxCard(checkout);
  const data = await paystack('/refund','POST',{transaction:positiveId(checkout.providerPaymentId),amount:amountCents,currency:'USD',reference:'vanta-'+uuid(operationId)});
  return validateRefund(data,checkout.providerPaymentId,amountCents);
}
export async function inspectSandboxRefund(id:string,paymentId:string,amountCents:number) {
  const result=validateRefund(await paystack('/refund/'+positiveId(id)),paymentId,amountCents);
  if(result.providerId!==id)throw new Error('Refund ID mismatch');
  return result;
}
export function validateDispute(data:any,paymentId:string) {
  if (data?.domain !== 'test' || data.transaction?.domain !== 'test' ||
      positiveId(data.transaction?.id) !== positiveId(paymentId) || data.transaction?.currency !== 'USD' ||
      typeof data.status !== 'string') throw new Error('Dispute binding mismatch');
  return {providerId:String(positiveId(data.id)),status:data.status as string,resolution:typeof data.resolution==='string'?data.resolution:null,refundCents:Number.isSafeInteger(data.refund_amount)&&data.refund_amount>=0?data.refund_amount as number:null};
}
export async function inspectSandboxDispute(id:string,paymentId:string) {
  const result=validateDispute(await paystack('/dispute/'+positiveId(id)),paymentId);
  if(result.providerId!==id)throw new Error('Dispute ID mismatch');
  return result;
}
export function validateWiseRecipient(data:any,recipientId:number,target:string,profileId:number) {
  if (positiveId(data?.id) !== recipientId || data.currency !== target ||
      positiveId(data.profile) !== profileId || data.active === false) throw new Error('Recipient binding mismatch');
  return {recipientId,targetCurrency:target};
}
export function validateWiseTransfer(data:any, expected:{recipientId:number;quoteId:string;operationId:string;target:string}) {
  if (positiveId(data?.targetAccount) !== expected.recipientId || data.quoteUuid !== expected.quoteId ||
      data.customerTransactionId !== expected.operationId || data.sourceCurrency !== 'USD' ||
      data.targetCurrency !== expected.target || !['incoming_payment_waiting','processing','funds_converted','outgoing_payment_sent','cancelled','funds_refunded','bounced_back','charged_back','unknown'].includes(data.status)) throw new Error('Transfer binding mismatch');
  return {providerId:String(positiveId(data.id)),status:data.status as string};
}
export async function prepareWiseTransfer(sourceCents:number,target:string,recipientId:number,operationId:string) {
  assertWiseSandbox(); cents(sourceCents);
  if(sourceCents<2000 || !/^[A-Z]{3}$/.test(target))throw new Error('Payout quote unavailable');
  const profileId=positiveId(process.env.VANTA_WISE_SANDBOX_PROFILE_ID);
  validateWiseRecipient(await wise('/accounts/'+positiveId(recipientId)),recipientId,target,profileId);
  const data=await wise('/profiles/'+profileId+'/quotes','POST',{sourceCurrency:'USD',targetCurrency:target,sourceAmount:sourceCents/100,targetAccount:recipientId,payOut:'BANK_TRANSFER'});
  const quote=validateWiseQuote(data,sourceCents,target);
  return {...quote,quoteId:uuid(quote.quoteId),operationId:uuid(operationId),recipientId,target};
}
export async function createWiseDraft(expected:{recipientId:number;quoteId:string;operationId:string;target:string}) {
  assertWiseSandbox();
  const payload={targetAccount:positiveId(expected.recipientId),quoteUuid:uuid(expected.quoteId),customerTransactionId:uuid(expected.operationId),details:{reference:'VANTA sandbox'}};
  return validateWiseTransfer(await wise('/transfers','POST',payload),expected);
}
export async function inspectWiseDraft(id:string,expected:{recipientId:number;quoteId:string;operationId:string;target:string}) {
  const result=validateWiseTransfer(await wise('/transfers/'+positiveId(id)),expected);
  if(result.providerId!==id)throw new Error('Transfer ID mismatch');
  return result;
}

export async function verifySandboxRenewal(event:any, expected:{subscriptionCode:string;planCode:string;email:string;amountCents:number}) {
  assertPaystackSandbox();
  const invoice=event?.data;
  if(event?.event!=='invoice.update'||invoice?.domain!=='test'||invoice.paid!==true||
     invoice.status!=='success'||invoice.amount!==expected.amountCents||
     invoice.subscription?.subscription_code!==expected.subscriptionCode||
     typeof invoice.invoice_code!=='string'||!/^INV_[A-Za-z0-9]+$/.test(invoice.invoice_code)||
     typeof invoice.transaction?.reference!=='string'||! /^[A-Za-z0-9.=-]{12,100}$/.test(invoice.transaction.reference)) throw new Error('Unverified renewal invoice');
  await inspectSandboxSubscription(expected.subscriptionCode,expected.planCode,expected.email,expected.amountCents);
  const data=await paystack('/transaction/verify/'+encodeURIComponent(invoice.transaction.reference));
  if(data?.domain!=='test'||data.status!=='success'||data.currency!=='USD'||data.amount!==expected.amountCents||
    data.channel!=='card'||data.reference!==invoice.transaction.reference||
    positiveId(data.id)!==positiveId(invoice.transaction.id)||
    data.customer?.email?.toLowerCase()!==expected.email.toLowerCase()||
    !Number.isFinite(Date.parse(data.paid_at||'')))throw new Error('Renewal transaction mismatch');
  return {providerPaymentId:String(data.id),reference:data.reference as string,invoiceCode:invoice.invoice_code as string,paidAt:new Date(data.paid_at)};
}

export async function resolveSandboxDispute(id:string,paymentId:string,amountCents:number,input:Record<string,unknown>){
  assertPaystackSandbox();
  const current=await inspectSandboxDispute(id,paymentId);
  if(current.status==='resolved')return current;
  if(current.status!=='pending'&&current.status!=='awaiting-merchant-feedback')throw new Error('Dispute not open');
  if(input.resolution!=='merchant-accepted'&&input.resolution!=='declined')throw new Error('Invalid dispute resolution');
  const reason=typeof input.message==='string'?input.message.trim():'';
  const filename=typeof input.uploadedFilename==='string'?input.uploadedFilename:'';
  if(reason.length<10||reason.length>500||! /^[A-Za-z0-9_.-]{1,150}$/.test(filename))throw new Error('Resolution evidence required');
  const refundAmount=input.resolution==='declined'?0:cents(input.refundCents,amountCents);
  await paystack('/dispute/'+positiveId(id)+'/resolve','PUT',{resolution:input.resolution,message:reason,refund_amount:refundAmount,uploaded_filename:filename});
  return inspectSandboxDispute(id,paymentId);
}

export function wiseCreatorSandboxEnabled(){
  return financeSandboxEnabled()&&wiseSandboxEnabled()&&process.env.VANTA_WISE_CREATOR_SANDBOX_ENABLED==='true'&&process.env.VANTA_FINANCE_SANDBOX_DATABASE_CONFIRMED==='true';
}
export function assertWiseCreatorSandbox(){
  if(!wiseCreatorSandboxEnabled())throw new Error('Creator payout sandbox unavailable');
}
export function validateSandboxRecipientFixture(input:unknown,target:string){
  if(!input||typeof input!=='object'||Array.isArray(input))throw new Error('Missing sandbox recipient fixture');
  const x=input as Record<string,any>;
  const details=x.details;
  if(x.currency!==target||typeof x.accountHolderName!=='string'||!/^Test [A-Za-z ]{2,60}$/.test(x.accountHolderName)||
     !details||details.legalType!=='PRIVATE')throw new Error('Only configured synthetic test recipients are supported');
  if(target==='GBP'&&x.type==='sort_code'&&/^\d{6}$/.test(details.sortCode)&&/^\d{8}$/.test(details.accountNumber))
    return {currency:target,type:'sort_code',accountHolderName:x.accountHolderName,details:{legalType:'PRIVATE',sortCode:details.sortCode,accountNumber:details.accountNumber}};
  if(target==='EUR'&&x.type==='iban'&&/^[A-Z]{2}[0-9]{2}[A-Z0-9]{11,30}$/.test(details.iban))
    return {currency:target,type:'iban',accountHolderName:x.accountHolderName,details:{legalType:'PRIVATE',iban:details.iban}};
  throw new Error('Unsupported sandbox fixture');
}
export async function createWiseSandboxBeneficiary(target:string){
  assertWiseCreatorSandbox();
  if(!['GBP','EUR'].includes(target))throw new Error('Unsupported sandbox corridor');
  const profile=positiveId(process.env.VANTA_WISE_SANDBOX_PROFILE_ID);
  const fixture=validateSandboxRecipientFixture(JSON.parse(process.env['VANTA_WISE_TEST_RECIPIENT_'+target]||'null'),target);
  const data=await wise('/accounts','POST',{...fixture,profile,ownedByCustomer:false});
  const recipientId=positiveId(data.id);
  return validateWiseRecipient(data,recipientId,target,profile);
}
export function allowedWiseSimulationTransition(current:string,next:unknown){
  const transitions:Record<string,string[]>={incoming_payment_waiting:['processing','cancelled'],processing:['funds_converted','cancelled'],funds_converted:['outgoing_payment_sent'],outgoing_payment_sent:['bounced_back'],bounced_back:['funds_refunded']};
  return typeof next==='string'&&(transitions[current]||[]).includes(next);
}
export async function simulateWiseCreatorTransfer(id:string,expected:{recipientId:number;quoteId:string;operationId:string;target:string},next:unknown){
  assertWiseCreatorSandbox();
  if(process.env.VANTA_WISE_SANDBOX_SIMULATION_ENABLED!=='true')throw new Error('Wise simulation disabled');
  const current=await inspectWiseDraft(id,expected);
  if(!allowedWiseSimulationTransition(current.status,next))throw new Error('Invalid simulation transition');
  await wise('/simulation/transfers/'+positiveId(id)+'/'+String(next));
  return inspectWiseDraft(id,expected);
}
