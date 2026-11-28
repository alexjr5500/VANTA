import { createHmac,timingSafeEqual } from 'crypto';
type Mode='test'|'live';
type Intent={reference:string;amountCents:number;email:string;product:'coins'|'badge';orderId:string;planCode?:string};
function reference(value:string){if(!/^[A-Za-z0-9.=-]{12,100}$/.test(value))throw new Error('Invalid reference');return value;}
export function paystackMode():Mode|null{
 const key=process.env.VANTA_PAYSTACK_SECRET_KEY||'';
 if(process.env.VANTA_PAYSTACK_MODE==='test'&&process.env.NODE_ENV!=='production'&&/^sk_test_[A-Za-z0-9]+$/.test(key))return 'test';
 if(process.env.VANTA_PAYSTACK_MODE==='live'&&process.env.VANTA_PAYSTACK_MERCHANT_APPROVED==='true'&&process.env.VANTA_PAYSTACK_USD_APPROVED==='true'&&process.env.VANTA_FINANCE_EMERGENCY_HALT!=='true'&&/^sk_live_[A-Za-z0-9]+$/.test(key))return 'live';
 return null;
}
export function validPaystackCheckoutUrl(v:unknown):v is string{
 if(typeof v!=='string')return false;
 try{const u=new URL(v);return u.protocol==='https:'&&u.hostname==='checkout.paystack.com'&&!u.username&&!u.password&&!u.port&&/^\/[A-Za-z0-9_-]+$/.test(u.pathname);}catch{return false;}
}
export function validatePaystackPayment(data:Record<string,any>,intent:Intent,mode:Mode){
 if(data.domain!==mode||data.status!=='success'||data.reference!==intent.reference||data.currency!=='USD'||data.amount!==intent.amountCents||data.channel!=='card'||data.customer?.email?.toLowerCase()!==intent.email.toLowerCase()||!Number.isSafeInteger(data.id)||data.id<=0||data.metadata?.vantaOrderId!==intent.orderId||data.metadata?.product!==intent.product||!Number.isFinite(Date.parse(data.paid_at||'')))throw new Error('Paystack payment proof mismatch');
 if(intent.planCode&&data.plan_object?.plan_code!==intent.planCode)throw new Error('Subscription plan proof mismatch');
 return {providerPaymentId:String(data.id),reference:data.reference,paidAt:new Date(data.paid_at)};
}
export function verifyPaystackSignature(raw:string,signature:unknown,secret:string){
 if(!secret||typeof signature!=='string'||! /^[0-9a-f]{128}$/i.test(signature))return false;
 return timingSafeEqual(Buffer.from(signature,'hex'),createHmac('sha512',secret).update(raw).digest());
}
async function call(path:string,method:'GET'|'POST',body?:Record<string,unknown>){
 if(!paystackMode())throw new Error('Paystack provider unavailable');
 const response=await fetch('https://api.paystack.co'+path,{method,redirect:'error',signal:AbortSignal.timeout(12000),headers:{Authorization:'Bearer '+process.env.VANTA_PAYSTACK_SECRET_KEY,'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});
 if(!response.ok)throw new Error('Paystack request failed');
 const json=await response.json();if(json.status!==true||!json.data)throw new Error('Invalid Paystack response');return json.data as Record<string,any>;
}
// Internal adapter: call only after durable order/reference reservation. Never
// accept intent fields from an untrusted client. Ambiguous init -> verify first.
export async function initializePaystackCheckout(intent:Intent,callbackUrl:string){
 reference(intent.reference);
 if(!Number.isSafeInteger(intent.amountCents)||intent.amountCents<1||!intent.email||intent.planCode)throw new Error('Invalid one-time intent');
 const callback=new URL(callbackUrl);
 const origin=new URL(process.env.APP_PUBLIC_URL||process.env.FRONTEND_URL||'');
 if(callback.origin!==origin.origin||callback.protocol!=='https:'||callback.pathname!=='/balance')throw new Error('Invalid callback');
 const data=await call('/transaction/initialize','POST',{reference:intent.reference,amount:intent.amountCents,currency:'USD',email:intent.email,channels:['card'],callback_url:callback.href,metadata:{vantaOrderId:intent.orderId,product:intent.product}});
 if(data.reference!==intent.reference||!validPaystackCheckoutUrl(data.authorization_url))throw new Error('Checkout response mismatch');
 return {reference:intent.reference,checkoutUrl:data.authorization_url as string};
}
export async function verifyPaystackCheckout(intent:Intent){
 const mode=paystackMode();if(!mode)throw new Error('Provider disabled');
 return validatePaystackPayment(await call('/transaction/verify/'+encodeURIComponent(reference(intent.reference)),'GET'),intent,mode);
}
export async function inspectPaystackSubscription(code:string,expectedPlan:string,email:string){
 if(!/^SUB_[A-Za-z0-9]+$/.test(code)||!/^PLN_[A-Za-z0-9]+$/.test(expectedPlan))throw new Error('Invalid subscription identifiers');
 const data=await call('/subscription/'+encodeURIComponent(code),'GET');
 if(data.subscription_code!==code||data.plan?.plan_code!==expectedPlan||data.customer?.email?.toLowerCase()!==email.toLowerCase()||data.domain!==paystackMode())throw new Error('Subscription binding mismatch');
 // Active subscription is not proof of a paid renewal.
 return {subscriptionCode:code,status:String(data.status),nextPaymentDate:data.next_payment_date||null};
}
