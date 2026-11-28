import { randomUUID } from 'crypto';
import type { Prisma, ShopPaystackCheckout, SandboxFinanceOperation } from '@prisma/client';
import { prisma } from '../prisma';
import { BADGE_PLAN_BY_ID } from '../config/verification-badge.config';
import { paystackTestCheckoutEnabled } from './shop-paystack-proof.service';
import { verificationPaymentService } from './verification-payment.service';
import {
  assertPaystackSandbox,assertWiseSandbox,financeSandboxEnabled,cents,uuid,positiveId,
  fetchRecurringPlan,createSandboxSubscription,cancelSandboxSubscription,inspectSandboxSubscription,
  signedSandboxEvent,verifySandboxRenewal,submitSandboxRefund,inspectSandboxRefund,inspectSandboxDispute,
  prepareWiseTransfer,createWiseDraft,inspectWiseDraft
} from './sandbox-finance-provider.service';

type Proof = {orderId:string;reference:string;amountCents:number;email:string;product:'coins'|'badge';providerPaymentId:string};
function proof(c:ShopPaystackCheckout):Proof {
  if(!c.providerPaymentId||!c.paidAt||!c.settledAt||!['coins','badge'].includes(c.product))throw new Error('Settled test payment required');
  return {orderId:c.orderId,reference:c.reference,amountCents:c.amountCents,email:c.email,product:c.product as Proof['product'],providerPaymentId:c.providerPaymentId};
}
function evidence(op:SandboxFinanceOperation):Record<string,any>{
  if(!op.evidence||typeof op.evidence!=='object'||Array.isArray(op.evidence))throw new Error('Operation evidence missing');
  return op.evidence as Record<string,any>;
}
function display(op:SandboxFinanceOperation){
  return {id:op.id,kind:op.kind,subjectId:op.subjectId,state:op.state,providerId:op.providerId,amountCents:op.amountCents,currency:op.currency,createdAt:op.createdAt,updatedAt:op.updatedAt};
}
async function lock(tx:Prisma.TransactionClient,key:string){
  await tx.$queryRaw`SELECT 1::int AS locked FROM (SELECT pg_advisory_xact_lock(hashtext(${key})::bigint)) AS finance_lock`;
}
async function activeUser(userId:string){
  const user=await prisma.user.findUnique({where:{id:userId},select:{status:true,email:true,emailVerified:true}});
  if(user?.status!=='ACTIVE'||!user.emailVerified||!user.email)throw new Error('Verified active account required');
  return user;
}
async function uncertain(id:string) {
  await prisma.sandboxFinanceOperation.updateMany({where:{id,state:'DISPATCHING'},data:{state:'RECONCILIATION'}});
}
async function dispatch<T extends {providerId?:string;status:string}>(op:SandboxFinanceOperation,call:()=>Promise<T>,store:(result:T)=>Promise<SandboxFinanceOperation>){
  const claim=await prisma.sandboxFinanceOperation.updateMany({where:{id:op.id,state:'RESERVED'},data:{state:'DISPATCHING'}});
  if(claim.count!==1)throw new Error('Operation already submitted; reconcile before retrying');
  try{return display(await store(await call()));}catch(error){await uncertain(op.id);throw error;}
}
export function assertRefundCapacity(original:number,alreadyReserved:number,requested:number){
  cents(original);cents(requested,original);
  if(!Number.isSafeInteger(alreadyReserved)||alreadyReserved<0||alreadyReserved+requested>original)throw new Error('Refund exceeds remaining amount');
}
export async function startRecurringSandbox(userId:string,orderId:string,consent:unknown){
  assertPaystackSandbox();if(!paystackTestCheckoutEnabled()||consent!==true)throw new Error('Explicit recurring payment consent required');
  const user=await activeUser(userId);
  const checkout=await prisma.shopPaystackCheckout.findFirst({where:{orderId,payerId:userId,product:'badge'}});
  const order=await prisma.verificationPurchase.findFirst({where:{id:orderId,userId,recipientUserId:null,paymentMode:'test',network:'paystack-card',status:'COMPLETED'}});
  const badge=await prisma.verificationBadge.findUnique({where:{userId}});
  if(!checkout||!order||!badge?.expiresAt||badge.status!=='ACTIVE'||badge.sourcePurchaseId!==orderId||checkout.email.toLowerCase()!==user.email!.toLowerCase())throw new Error('Eligible self-purchased badge required');
  const p=proof(checkout);const plan=await fetchRecurringPlan(order.planId);
  if(p.amountCents!==plan.amountCents||badge.expiresAt<=new Date())throw new Error('Plan or expiry mismatch');
  const start=badge.expiresAt;
  const op=await prisma.$transaction(async tx=>{
    await lock(tx,'sandbox-subscription:'+userId);
    if(await tx.sandboxFinanceOperation.findFirst({where:{kind:'SUBSCRIPTION',ownerId:userId}}))throw new Error('Existing subscription must be reconciled first');
    return tx.sandboxFinanceOperation.create({data:{id:randomUUID(),kind:'SUBSCRIPTION',subjectId:orderId,ownerId:userId,actorId:userId,amountCents:p.amountCents,currency:'USD',evidence:{planId:order.planId,planCode:plan.planCode,firstRenewalAt:start.toISOString()}}});
  });
  return dispatch(op,()=>createSandboxSubscription(p,order.planId,start),async result=>prisma.sandboxFinanceOperation.update({where:{id:op.id},data:{providerId:result.subscriptionCode,state:'SUBMITTED',evidence:{...evidence(op),providerStatus:result.status,nextPaymentDate:result.nextPaymentDate}}}));
}
export async function getRecurringSandbox(userId:string){
  assertPaystackSandbox();
  const op=await prisma.sandboxFinanceOperation.findFirst({where:{kind:'SUBSCRIPTION',ownerId:userId}});
  if(!op)return null;
  if(!op.providerId)return display(op);
  const c=await prisma.shopPaystackCheckout.findUniqueOrThrow({where:{orderId:op.subjectId}});
  const r=await inspectSandboxSubscription(op.providerId,evidence(op).planCode,c.email,op.amountCents);
  return {...display(op),providerStatus:r.status,nextPaymentDate:r.nextPaymentDate};
}
export async function stopRecurringSandbox(userId:string){
  assertPaystackSandbox();
  const op=await prisma.sandboxFinanceOperation.findFirst({where:{kind:'SUBSCRIPTION',ownerId:userId,providerId:{not:null}}});
  if(!op?.providerId)throw new Error('Subscription requires reconciliation');
  const c=await prisma.shopPaystackCheckout.findUniqueOrThrow({where:{orderId:op.subjectId}});
  const result=await cancelSandboxSubscription(op.providerId,evidence(op).planCode,c.email,op.amountCents);
  return { ...display(op),providerStatus:result.status,nextPaymentDate:result.nextPaymentDate };
}
export async function handleSandboxPaystackEvent(raw:string,signature:unknown){
  const event=signedSandboxEvent(raw,signature);
  const data=event.data;
  if(!['invoice.update','invoice.payment_failed','subscription.not_renew','subscription.disable'].includes(event.event))return {ignored:true};
  const subscriptionCode=data.subscription?.subscription_code||data.subscription_code;
  if(typeof subscriptionCode!=='string')throw new Error('Subscription code missing');
  const op=await prisma.sandboxFinanceOperation.findFirst({where:{kind:'SUBSCRIPTION',providerId:subscriptionCode}});
  if(!op)return {ignored:true};
  const c=await prisma.shopPaystackCheckout.findUniqueOrThrow({where:{orderId:op.subjectId}});
  const e=evidence(op);
  if(event.event!=='invoice.update'||data.paid!==true){
    const result=await inspectSandboxSubscription(subscriptionCode,e.planCode,c.email,op.amountCents);
    await prisma.sandboxFinanceOperation.update({where:{id:op.id},data:{evidence:{...e,providerStatus:result.status,nextPaymentDate:result.nextPaymentDate}}});
    return {received:true};
  }
  if(!paystackTestCheckoutEnabled())throw new Error('Test checkout disabled');
  const payment=await verifySandboxRenewal(event,{subscriptionCode,planCode:e.planCode,email:c.email,amountCents:op.amountCents});
  if(payment.paidAt.getTime()<Date.parse(e.firstRenewalAt)-60000||payment.paidAt.getTime()>Date.now()+60000)throw new Error('Renewal outside authorized period');
  const plan=BADGE_PLAN_BY_ID.get(e.planId);
  if(!plan||Math.round(plan.priceUSD*100)!==op.amountCents)throw new Error('Renewal plan unavailable');
  await activeUser(op.ownerId);
  const renewal=await prisma.$transaction(async tx=>{
    await lock(tx,'sandbox-subscription:'+op.ownerId);
    const existing=await tx.sandboxFinanceOperation.findFirst({where:{kind:'RENEWAL',providerId:payment.providerPaymentId}});
    if(existing){
      if(existing.ownerId!==op.ownerId||evidence(existing).subscriptionId!==op.id||evidence(existing).invoiceCode!==payment.invoiceCode)throw new Error('Payment belongs to another renewal');
      return existing;
    }
    const other=await tx.sandboxFinanceOperation.findFirst({where:{kind:'RENEWAL',ownerId:op.ownerId,state:{not:'COMPLETED'}}});
    if(other)throw new Error('Previous renewal needs reconciliation');
    if(await tx.shopPaystackCheckout.findFirst({where:{OR:[{providerPaymentId:payment.providerPaymentId},{reference:payment.reference}]}}))throw new Error('Payment already bound');
    const badge=await tx.verificationBadge.findUnique({where:{userId:op.ownerId}});
    if(!badge||!['ACTIVE','EXPIRED'].includes(badge.status)||badge.planId!==plan.id)throw new Error('Badge not eligible for renewal');
    const expiresAt=new Date(payment.paidAt.getTime()+30*60000);
    const order=await tx.verificationPurchase.create({data:{userId:op.ownerId,planId:plan.id,amount:op.amountCents/100,currency:'USD',network:'paystack-card',paymentMode:'test',status:'PENDING',expiresAt,createdAt:payment.paidAt}});
    await tx.shopPaystackCheckout.create({data:{orderId:order.id,payerId:op.ownerId,product:'badge',email:c.email,reference:payment.reference,amountCents:op.amountCents,providerPaymentId:payment.providerPaymentId,paidAt:payment.paidAt,expiresAt,createdAt:payment.paidAt}});
    return tx.sandboxFinanceOperation.create({data:{id:randomUUID(),kind:'RENEWAL',subjectId:order.id,ownerId:op.ownerId,actorId:op.ownerId,amountCents:op.amountCents,currency:'USD',providerId:payment.providerPaymentId,evidence:{subscriptionId:op.id,invoiceCode:payment.invoiceCode}}});
  });
  if(renewal.state==='COMPLETED')return {duplicate:true};
  const order=await prisma.verificationPurchase.findUniqueOrThrow({where:{id:renewal.subjectId}});
  await verificationPaymentService.activateEntitlementFromOrder(op.ownerId,order,{mode:'test',providerReference:'paystack:'+payment.providerPaymentId});
  await prisma.$transaction([
    prisma.shopPaystackCheckout.update({where:{orderId:order.id},data:{settledAt:new Date()}}),
    prisma.sandboxFinanceOperation.update({where:{id:renewal.id},data:{state:'COMPLETED'}})
  ]);
  return {received:true};
}
export async function refundSandboxCard(adminId:string,orderId:string,amount:unknown,requestId:unknown){
  assertPaystackSandbox();
  const id=uuid(requestId);const amountCents=cents(amount);
  const c=await prisma.shopPaystackCheckout.findUniqueOrThrow({where:{orderId}});const p=proof(c);
  const op=await prisma.$transaction(async tx=>{
    await lock(tx,'sandbox-refund:'+orderId);
    const existing=await tx.sandboxFinanceOperation.findUnique({where:{id}});
    if(existing){
      if(existing.kind!=='REFUND'||existing.subjectId!==orderId||existing.amountCents!==amountCents)throw new Error('Request ID already used');
      return existing;
    }
    if(await tx.sandboxFinanceOperation.findFirst({where:{kind:'DISPUTE',subjectId:orderId}}))throw new Error('Disputed payment requires manual review');
    const total=await tx.sandboxFinanceOperation.aggregate({where:{kind:'REFUND',subjectId:orderId},_sum:{amountCents:true}});
    assertRefundCapacity(c.amountCents,total._sum.amountCents||0,amountCents);
    return tx.sandboxFinanceOperation.create({data:{id,kind:'REFUND',subjectId:orderId,ownerId:c.payerId,actorId:adminId,amountCents,currency:'USD'}});
  });
  if(op.state!=='RESERVED')return display(op);
  return dispatch(op,()=>submitSandboxRefund(p,amountCents,id),async result=>prisma.sandboxFinanceOperation.update({where:{id},data:{providerId:result.providerId,state:'RECONCILIATION',evidence:{providerStatus:result.status,ledgerReconciled:false}}}));
}
export async function reconcileSandboxRefund(id:string){
  assertPaystackSandbox();const op=await prisma.sandboxFinanceOperation.findFirst({where:{id:uuid(id),kind:'REFUND'}});
  if(!op?.providerId)throw new Error('Unknown provider outcome; reconcile manually');
  const c=await prisma.shopPaystackCheckout.findUniqueOrThrow({where:{orderId:op.subjectId}});
  const r=await inspectSandboxRefund(op.providerId,proof(c).providerPaymentId,op.amountCents);
  return {...display(await prisma.sandboxFinanceOperation.update({where:{id:op.id},data:{state:'RECONCILIATION',evidence:{providerStatus:r.status,ledgerReconciled:false}}})),providerStatus:r.status,ledgerReconciled:false};
}
export async function recordSandboxDispute(adminId:string,orderId:string,disputeId:unknown){
  assertPaystackSandbox();
  const c=await prisma.shopPaystackCheckout.findUniqueOrThrow({where:{orderId}});const p=proof(c);
  const r=await inspectSandboxDispute(String(positiveId(disputeId)),p.providerPaymentId);
  return prisma.$transaction(async tx=>{
    await lock(tx,'sandbox-refund:'+orderId);
    const existing=await tx.sandboxFinanceOperation.findFirst({where:{kind:'DISPUTE',providerId:r.providerId}});
    if(existing&&existing.subjectId!==orderId)throw new Error('Dispute already bound');
    const data={providerStatus:r.status,resolution:r.resolution,ledgerReconciled:false};
    const op=existing?await tx.sandboxFinanceOperation.update({where:{id:existing.id},data:{evidence:data}}):
      await tx.sandboxFinanceOperation.create({data:{id:randomUUID(),kind:'DISPUTE',subjectId:orderId,ownerId:c.payerId,actorId:adminId,amountCents:c.amountCents,currency:'USD',state:'RECONCILIATION',providerId:r.providerId,evidence:data}});
    return {...display(op),...data};
  });
}
// Admin rehearsal only: bind a sandbox beneficiary and quote to a creator.
// Never debits the earnings ledger, funds a transfer or reports a payout as paid.
export async function quoteSandboxFiat(adminId:string,creatorId:string,input:Record<string,unknown>){
  assertWiseSandbox();
  await activeUser(creatorId);
  const amountCents=cents(input.sourceCents);const target=String(input.targetCurrency||'');
  const recipientId=positiveId(input.recipientId);const id=randomUUID();
  const quote=await prepareWiseTransfer(amountCents,target,recipientId,id);
  const op=await prisma.sandboxFinanceOperation.create({data:{id,kind:'WISE_DRAFT',subjectId:creatorId,ownerId:creatorId,actorId:adminId,amountCents,currency:'USD',evidence:quote}});
  return {...display(op),quote};
}
export async function submitSandboxFiat(id:string){
  assertWiseSandbox();const op=await prisma.sandboxFinanceOperation.findFirst({where:{id:uuid(id),kind:'WISE_DRAFT'}});
  if(!op)throw new Error('Quote not found');
  if(op.state!=='RESERVED')return display(op);
  const e=evidence(op);if(Date.parse(e.expiresAt)<=Date.now())throw new Error('Quote expired');
  const expected={recipientId:positiveId(e.recipientId),quoteId:uuid(e.quoteId),operationId:op.id,target:String(e.target)};
  return dispatch(op,()=>createWiseDraft(expected),async r=>prisma.sandboxFinanceOperation.update({where:{id:op.id},data:{providerId:r.providerId,state:'SUBMITTED',evidence:{...e,providerStatus:r.status,funded:false}}}));
}
export async function trackSandboxFiat(id:string){
  assertWiseSandbox();const op=await prisma.sandboxFinanceOperation.findFirst({where:{id:uuid(id),kind:'WISE_DRAFT'}});
  if(!op?.providerId)throw new Error('Transfer requires manual reconciliation');
  const e=evidence(op);const result=await inspectWiseDraft(op.providerId,{recipientId:positiveId(e.recipientId),quoteId:uuid(e.quoteId),operationId:op.id,target:String(e.target)});
  return {...display(await prisma.sandboxFinanceOperation.update({where:{id:op.id},data:{evidence:{...e,providerStatus:result.status,funded:false}}})),providerStatus:result.status,funded:false};
}
export async function listSandboxFinance(){
  if(!financeSandboxEnabled())throw new Error('Sandbox finance unavailable');
  const rows=await prisma.sandboxFinanceOperation.findMany({orderBy:{createdAt:'desc'},take:100});
  return rows.map(display);
}
