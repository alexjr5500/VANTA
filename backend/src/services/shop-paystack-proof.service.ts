import { prisma } from '../prisma';
import { shopSandboxEnabled } from '../config/shop-sandbox.config';
import { paystackMode } from './paystack-provider.service';
import type { Prisma } from '@prisma/client';
export function paystackTestCheckoutEnabled(){return shopSandboxEnabled()&&paystackMode()==='test'&&process.env.VANTA_PAYSTACK_TEST_CHECKOUT_ENABLED==='true';}
export async function requirePaystackTestProof(product:'coins'|'badge',order:{id:string;userId:string;amount:number;paymentMode:string|null},mode:unknown,reference:unknown,db:Prisma.TransactionClient=prisma){
 if(!paystackTestCheckoutEnabled()||mode!=='test'||order.paymentMode!=='test')throw new Error('Paystack sandbox unavailable');
 const proof=await db.shopPaystackCheckout.findFirst({where:{orderId:order.id,payerId:order.userId,product,providerPaymentId:{not:null},paidAt:{not:null}}});
 if(!proof?.providerPaymentId||!proof.paidAt||proof.paidAt>proof.expiresAt||proof.paidAt.getTime()<Math.floor(proof.createdAt.getTime()/1000)*1000||proof.amountCents!==Math.round(order.amount*100)||reference!=='paystack:'+proof.providerPaymentId)throw new Error('Verified Paystack payment required');
 return proof;
}
