import { assertNewMonetizationAllowed, monetizationPaused } from '../config/monetization-launch.config';
import { randomUUID } from 'crypto';
import type { ShopPaystackCheckout } from '@prisma/client';
import { isShopCustomCoinQuantity } from '../config/shop-custom-quantity.config';
import { prisma } from '../prisma';
import { BADGE_PLAN_BY_ID } from '../config/verification-badge.config';
import { VANTA_COIN_PACKAGES,coinsToUsd } from '../config/wallet.config';
import { createCoinPaymentSimulateToken } from '../config/coin-payments.config';
import { requireAppOrigin } from '../utils/app-origin';
import { paystackTestCheckoutEnabled } from './shop-paystack-proof.service';
import { initializePaystackCheckout,verifyPaystackCheckout,validPaystackCheckoutUrl } from './paystack-provider.service';
import { walletService } from './wallet.service';
import { verificationPaymentService } from './verification-payment.service';
import { resolveShopGiftRecipient } from './shop-gift.service';
function gate(){if(!paystackTestCheckoutEnabled())throw new Error('Paystack test checkout unavailable');}
async function orderFor(c:ShopPaystackCheckout){
 const where={id:c.orderId,userId:c.payerId,paymentMode:'test'};
 if(c.product==='coins')return prisma.purchaseOrder.findFirst({where:{...where,provider:'paystack',paymentMethod:'paystack-card'}});
 if(c.product==='badge')return prisma.verificationPurchase.findFirst({where:{...where,network:'paystack-card'}});
 throw new Error('Invalid card product');
}
function intent(c:ShopPaystackCheckout){if(c.product!=='coins'&&c.product!=='badge')throw new Error('Invalid product');return {reference:c.reference,amountCents:c.amountCents,email:c.email,product:c.product,orderId:c.orderId};}
function display(c:ShopPaystackCheckout,status:string){
 return {orderId:c.orderId,product:c.product,amount:c.amountCents/100,currency:'USD',mode:'card-test',provider:'paystack',expiresAt:c.expiresAt.toISOString(),status,checkoutUrl:!monetizationPaused()&&status==='PENDING'&&c.expiresAt>new Date()&&validPaystackCheckoutUrl(c.checkoutUrl)?c.checkoutUrl:null};
}
export async function createPaystackTestCheckout(payerId:string,input:Record<string,unknown>){
 assertNewMonetizationAllowed();
 gate();if(input.renew===true||!['coins','badge'].includes(String(input.product)))throw new Error('Unsupported product');
 const product=input.product as 'coins'|'badge';
 const user=await prisma.user.findUnique({where:{id:payerId},select:{email:true,emailVerified:true,status:true}});
 if(!user?.email||!user.emailVerified||user.status!=='ACTIVE')throw new Error('Verified email required');
 const recipientUserId=await resolveShopGiftRecipient(payerId,input.recipientId);
 const expiresAt=new Date(Date.now()+30*60000);
 const c=await prisma.$transaction(async tx=>{
  let orderId:string,amount:number;
  if(product==='coins'){
   let coins:number,packageId:string|null=null,packageName='Custom amount';
   if(input.packageId==='custom'){
    if(!isShopCustomCoinQuantity(input.customCoins))throw new Error('Invalid amount');
    coins=input.customCoins;amount=coinsToUsd(coins);
   }else{
    const catalog=VANTA_COIN_PACKAGES.find(p=>p.id===input.packageId);
    if(!catalog)throw new Error('Unknown package');
    const row=await tx.sparkCoinPackage.findUnique({where:{id:catalog.id}});
    if(!row?.isActive||row.coins!==catalog.coins||row.price!==catalog.price)throw new Error('Package unavailable');
    coins=row.coins;amount=row.price;packageId=row.id;packageName=row.name;
   }
   const order=await tx.purchaseOrder.create({data:{userId:payerId,recipientUserId,packageId,packageName,coins,amount,currency:'USD',provider:'paystack',paymentMethod:'paystack-card',paymentMode:'test',expiresAt,status:'PENDING'}});orderId=order.id;
  }else{
   const plan=typeof input.planId==='string'?BADGE_PLAN_BY_ID.get(input.planId):undefined;
   if(!plan)throw new Error('Unknown plan');const row=await tx.subscriptionPlan.findUnique({where:{id:plan.id}});
   if(!row?.isActive||row.price!==plan.priceUSD||row.durationMonths!==plan.durationMonths||row.badgeType!==plan.badgeType)throw new Error('Plan unavailable');
   if(recipientUserId&&await tx.verificationBadge.findFirst({where:{userId:recipientUserId,status:{in:['ACTIVE','SUSPENDED']}}}))throw new Error('Recipient badge unavailable');
   amount=plan.priceUSD;const order=await tx.verificationPurchase.create({data:{userId:payerId,recipientUserId,planId:plan.id,amount,currency:'USD',network:'paystack-card',paymentMode:'test',expiresAt,status:'PENDING'}});orderId=order.id;
  }
  const amountCents=Math.round(amount*100);if(!Number.isSafeInteger(amountCents)||amountCents<=0||Math.abs(amountCents/100-amount)>1e-8)throw new Error('Invalid catalog price');
  return tx.shopPaystackCheckout.create({data:{payerId,orderId,product,amountCents,email:user.email!,reference:'vanta-'+randomUUID(),expiresAt}});
 });
 const url=new URL('/balance',requireAppOrigin());url.searchParams.set('shopCard',c.orderId);
 // One initialization only; an interrupted request is recovered via verification,
 // never by automatically initializing a second provider payment.
 const session=await initializePaystackCheckout(intent(c),url.href);
 const bound=await prisma.shopPaystackCheckout.updateMany({where:{id:c.id,checkoutUrl:null},data:{checkoutUrl:session.checkoutUrl}});
 if(bound.count!==1)throw new Error('Checkout binding failed');
 return display({...c,checkoutUrl:session.checkoutUrl},'PENDING');
}
export async function listPaystackTestCheckouts(payerId:string){gate();const rows=await prisma.shopPaystackCheckout.findMany({where:{payerId,settledAt:null},orderBy:{createdAt:'desc'},take:10});return rows.map(r=>display(r,r.expiresAt>new Date()?'PENDING':'RECONCILIATION'));}
export async function resumePaystackTestCheckout(payerId:string,orderId:string){gate();const c=await prisma.shopPaystackCheckout.findFirst({where:{payerId,orderId}});if(!c)throw new Error('Checkout unavailable');const order=await orderFor(c);if(!order)throw new Error('Order unavailable');return display(c,order.status);}
export async function checkPaystackTestCheckout(payerId:string,orderId:string){
 gate();const c=await prisma.shopPaystackCheckout.findFirst({where:{payerId,orderId}});if(!c)throw new Error('Checkout unavailable');const order=await orderFor(c);if(!order||Math.round(order.amount*100)!==c.amountCents)throw new Error('Order mismatch');
 if(order.status==='COMPLETED'){await prisma.shopPaystackCheckout.updateMany({where:{id:c.id,settledAt:null},data:{settledAt:new Date()}});return {success:true,status:'COMPLETED',...('coins'in order?{coins:order.coins}:{})};}
 if(!['PENDING','PROCESSING','PAID','EXPIRED'].includes(order.status))return {success:false,status:'RECONCILIATION'};
 const proof=await verifyPaystackCheckout(intent(c));
 if(proof.paidAt.getTime()<Math.floor(c.createdAt.getTime()/1000)*1000||proof.paidAt>c.expiresAt)return {success:false,status:'RECONCILIATION'};
 const claim=await prisma.shopPaystackCheckout.updateMany({where:{id:c.id,OR:[{providerPaymentId:null},{providerPaymentId:proof.providerPaymentId}]},data:{providerPaymentId:proof.providerPaymentId,paidAt:proof.paidAt}});
 if(claim.count!==1)throw new Error('Payment already attached');
 const ref='paystack:'+proof.providerPaymentId;
 if(c.product==='coins')await walletService.completeCoinPurchase(payerId,orderId,{mode:'test',providerOrderId:ref,simulateToken:createCoinPaymentSimulateToken(order)});
 else await verificationPaymentService.activateEntitlementFromOrder(payerId,order,{mode:'test',providerReference:ref});
 await prisma.shopPaystackCheckout.updateMany({where:{id:c.id,providerPaymentId:proof.providerPaymentId},data:{settledAt:new Date()}});
 return {success:true,status:'COMPLETED',...('coins'in order?{coins:order.coins}:{})};
}
