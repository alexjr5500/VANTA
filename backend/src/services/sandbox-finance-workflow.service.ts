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
  prepareWiseTransfer,createWiseDraft,inspectWiseDraft,resolveSandboxDispute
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
export function display(op:SandboxFinanceOperation){
  return {id:op.id,kind:op.kind,subjectId:op.subjectId,state:op.state,providerId:op.providerId,amountCents:op.amountCents,currency:op.currency,createdAt:op.createdAt,updatedAt:op.updatedAt};
}
export async function lock(tx:Prisma.TransactionClient,key:string){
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
  if(!op){
    const badge=await prisma.verificationBadge.findUnique({where:{userId}});
    const order=badge?.sourcePurchaseId&&badge.status==='ACTIVE'&&badge.expiresAt&&badge.expiresAt>new Date()?await prisma.verificationPurchase.findFirst({where:{id:badge.sourcePurchaseId,userId,recipientUserId:null,status:'COMPLETED',paymentMode:'test',network:'paystack-card'}}):null;
    const checkout=order?await prisma.shopPaystackCheckout.findFirst({where:{orderId:order.id,payerId:userId,settledAt:{not:null},providerPaymentId:{not:null}}}):null;
    return {eligibleOrderId:checkout?.orderId||null};
  }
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
  await prisma.sandboxFinanceOperation.update({where:{id:op.id},data:{evidence:{...evidence(op),providerStatus:result.status,nextPaymentDate:result.nextPaymentDate}}});
  return { ...display(op),providerStatus:result.status,nextPaymentDate:result.nextPaymentDate };
}
export async function handleSandboxPaystackEvent(raw:string,signature:unknown){
  const event=signedSandboxEvent(raw,signature);
  const data=event.data;
  if(event.event==='refund.processed'||event.event==='refund.failed'||event.event==='refund.pending'||event.event==='refund.processing'){
    const providerId=String(positiveId(data.id));
    const op=await prisma.sandboxFinanceOperation.findFirst({where:{kind:'REFUND',providerId}});
    if(!op)return {ignored:true};
    await reconcileSandboxRefund(op.id);
    return {received:true};
  }
  if(['charge.dispute.create','charge.dispute.remind','charge.dispute.resolve'].includes(event.event)){
    const paymentId=String(positiveId(data.transaction?.id));
    const c=await prisma.shopPaystackCheckout.findUnique({where:{providerPaymentId:paymentId}});
    if(!c)return {ignored:true};
    const recorded=await recordSandboxDispute(c.payerId,c.orderId,data.id);
    if(event.event==='charge.dispute.resolve')await resolveRecordedSandboxDispute(c.payerId,recorded.id,{});
    return {received:true};
  }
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
  await dispatch(op,()=>submitSandboxRefund(p,amountCents,id),async result=>prisma.sandboxFinanceOperation.update({where:{id},data:{providerId:result.providerId,state:'RECONCILIATION',evidence:{providerStatus:result.status,ledgerReconciled:false}}}));
  return reconcileSandboxRefund(id);
}
export async function reconcileSandboxRefund(id:string){
  assertPaystackSandbox();const op=await prisma.sandboxFinanceOperation.findFirst({where:{id:uuid(id),kind:'REFUND'}});
  if(!op?.providerId)throw new Error('Unknown provider outcome; reconcile manually');
  const c=await prisma.shopPaystackCheckout.findUniqueOrThrow({where:{orderId:op.subjectId}});
  const r=await inspectSandboxRefund(op.providerId,proof(c).providerPaymentId,op.amountCents);
  if(r.status!=='processed'){
    if(op.state==='COMPLETED')return {...display(op),ledgerReconciled:true};
    return {...display(await prisma.sandboxFinanceOperation.update({where:{id:op.id},data:{evidence:{providerStatus:r.status,ledgerReconciled:false}}})),providerStatus:r.status,ledgerReconciled:false};
  }
  return reconcileCardLoss(op,c,op.amountCents,r.status);
}
export async function recordSandboxDispute(adminId:string,orderId:string,disputeId:unknown){
  assertPaystackSandbox();
  const c=await prisma.shopPaystackCheckout.findUniqueOrThrow({where:{orderId}});const p=proof(c);
  const r=await inspectSandboxDispute(String(positiveId(disputeId)),p.providerPaymentId);
  return prisma.$transaction(async tx=>{
    await lock(tx,'sandbox-refund:'+orderId);
    const existing=await tx.sandboxFinanceOperation.findFirst({where:{kind:'DISPUTE',providerId:r.providerId}});
    if(existing&&existing.subjectId!==orderId)throw new Error('Dispute already bound');
    if(existing?.state==='COMPLETED')return {...display(existing),ledgerReconciled:true};
    const data={...(existing?.evidence as object||{}),providerStatus:r.status,resolution:r.resolution,refundCents:r.refundCents,ledgerReconciled:false};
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

export function proportionalCoinReversal(coins:number,original:number,prior:number,amount:number){
  if(!Number.isSafeInteger(coins)||coins<=0)throw new Error('Invalid coin amount');
  assertRefundCapacity(original,prior,amount);
  return Number(BigInt(coins)*BigInt(prior+amount)/BigInt(original)-BigInt(coins)*BigInt(prior)/BigInt(original));
}
async function reconcileCardLoss(op:SandboxFinanceOperation,c:ShopPaystackCheckout,amount:number,providerStatus:string){
  return prisma.$transaction(async tx=>{
    await lock(tx,'sandbox-refund:'+c.orderId);
    const current=await tx.sandboxFinanceOperation.findUniqueOrThrow({where:{id:op.id}});
    if(current.state==='COMPLETED')return {...display(current),ledgerReconciled:true};
    const previous=await tx.sandboxFinanceOperation.findMany({where:{subjectId:c.orderId,kind:{in:['REFUND','DISPUTE']},state:'COMPLETED'}});
    const prior=previous.reduce((sum,x)=>sum+Number(evidence(x).appliedCents||0),0);
    assertRefundCapacity(c.amountCents,prior,amount);
    const full=prior+amount===c.amountCents;
    const manual=async(reason:string)=>({...display(await tx.sandboxFinanceOperation.update({where:{id:op.id},data:{state:'RECONCILIATION',evidence:{...(current.evidence as object||{}),providerStatus,ledgerReconciled:false,reason}}})),ledgerReconciled:false,reason});
    if(c.product==='coins'){
      const order=await tx.purchaseOrder.findFirst({where:{id:c.orderId,userId:c.payerId,provider:'paystack',paymentMode:'test',paymentMethod:'paystack-card',status:'COMPLETED'}});
      if(!order||Math.round(order.amount*100)!==c.amountCents)return manual('Original coin purchase requires review');
      const recipient=order.recipientUserId||order.userId;
      const delta=proportionalCoinReversal(order.coins,c.amountCents,prior,amount);
      await tx.$queryRaw`SELECT "id" FROM "Wallet" WHERE "userId"=${recipient} FOR UPDATE`;
      const wallet=await tx.wallet.findUnique({where:{userId:recipient}});
      if(!wallet||wallet.coinBalance-wallet.lockedCoins<delta)return manual('Insufficient spendable coins; review required');
      if(delta>0){
        const changed=await tx.wallet.updateMany({where:{id:wallet.id,coinBalance:wallet.coinBalance,lockedCoins:wallet.lockedCoins},data:{coinBalance:{decrement:delta}}});
        if(changed.count!==1)throw new Error('Wallet changed');
        await tx.walletTransaction.create({data:{walletId:wallet.id,userId:recipient,type:'REFUND',currency:'VANTA',amount:-delta,fee:0,balanceBefore:wallet.coinBalance,balance:wallet.coinBalance-delta,status:'COMPLETED',reference:op.id,description:'Verified sandbox card reversal',metadata:JSON.stringify({orderId:c.orderId,amountCents:amount})}});
      }
      if(full)await tx.purchaseOrder.update({where:{id:order.id},data:{status:'REFUNDED',refundedAt:new Date(),refundedBy:op.actorId,refundReason:'Verified sandbox card reversal'}});
    }else if(c.product==='badge'){
      const order=await tx.verificationPurchase.findFirst({where:{id:c.orderId,userId:c.payerId,paymentMode:'test',network:'paystack-card',status:'COMPLETED'}});
      if(!order||Math.round(order.amount*100)!==c.amountCents)return manual('Original badge purchase requires review');
      // Partial refunds retain the paid term; full refunds only revoke an exact current source.
      if(full){
        const recipient=order.recipientUserId||order.userId;
        const activeSubscription=await tx.sandboxFinanceOperation.findFirst({where:{kind:'SUBSCRIPTION',ownerId:recipient}});
        if(activeSubscription&&!['non-renewing','cancelled','complete','completed'].includes(evidence(activeSubscription).providerStatus))return manual('Cancel recurring billing before badge reversal');
        const badge=await tx.verificationBadge.findUnique({where:{userId:recipient}});
        if(badge?.sourcePurchaseId!==order.id||badge.status!=='ACTIVE')return manual('Badge changed or expired; review entitlement');
        const previousPurchase=await tx.verificationPurchase.findFirst({where:{id:{not:order.id},status:'COMPLETED',OR:[{userId:recipient,recipientUserId:null},{recipientUserId:recipient}]}});
        if(previousPurchase)return manual('Stacked badge terms require review');
        const claim=await tx.verificationBadge.updateMany({where:{userId:recipient,sourcePurchaseId:order.id,status:'ACTIVE'},data:{status:'REVOKED',revokedAt:new Date(),revokedBy:op.actorId,revokeReason:'Verified sandbox card reversal'}});
        if(claim.count!==1)throw new Error('Badge changed');
        if(badge.badgeType==='GOLD')await tx.creatorMembership.updateMany({where:{userId:recipient,planId:order.planId,status:'ACTIVE',paymentMethod:'paystack-card',paymentTxHash:'paystack:'+c.providerPaymentId},data:{status:'CANCELLED',cancelledAt:new Date(),autoRenew:false}});
        await tx.verificationPurchase.update({where:{id:order.id},data:{status:'REFUNDED',refundedAt:new Date(),refundedBy:op.actorId,refundReason:'Verified sandbox card reversal'}});
      }
    }else return manual('Unsupported product');
    return {...display(await tx.sandboxFinanceOperation.update({where:{id:op.id},data:{state:'COMPLETED',evidence:{...(current.evidence as object||{}),providerStatus,ledgerReconciled:true,appliedCents:amount}}})),ledgerReconciled:true};
  });
}
export async function resolveRecordedSandboxDispute(adminId:string,id:string,input:Record<string,unknown>){
  assertPaystackSandbox();
  const op=await prisma.sandboxFinanceOperation.findFirst({where:{id:uuid(id),kind:'DISPUTE'}});
  if(!op?.providerId)throw new Error('Dispute unavailable');
  const c=await prisma.shopPaystackCheckout.findUniqueOrThrow({where:{orderId:op.subjectId}});
  const p=proof(c);
  const current=await inspectSandboxDispute(op.providerId,p.providerPaymentId);
  let result=current;
  if(current.status!=='resolved'){
    if(input.resolution!=='merchant-accepted'&&input.resolution!=='declined')return {...display(op),providerStatus:current.status,ledgerReconciled:false};
    await prisma.$transaction(async tx=>{
      await lock(tx,'sandbox-refund:'+c.orderId);
      if(await tx.sandboxFinanceOperation.findFirst({where:{kind:'REFUND',subjectId:c.orderId}}))throw new Error('Existing refund requires review');
      const latest=await tx.sandboxFinanceOperation.findUniqueOrThrow({where:{id:op.id}});
      if(evidence(latest).resolutionAttempted)throw new Error('Dispute submission requires reconciliation');
      const claim=await tx.sandboxFinanceOperation.updateMany({where:{id:op.id,state:'RECONCILIATION'},data:{actorId:adminId,evidence:{...evidence(latest),resolutionAttempted:true}}});
      if(claim.count!==1)throw new Error('Dispute submission requires reconciliation');
    });
    result=await resolveSandboxDispute(op.providerId,p.providerPaymentId,c.amountCents,input);
  }
  if(result.status!=='resolved')return {...display(op),providerStatus:result.status,ledgerReconciled:false};
  if(result.resolution==='merchant-accepted'&&result.refundCents&&result.refundCents<=c.amountCents){
    if(await prisma.sandboxFinanceOperation.findFirst({where:{kind:'REFUND',subjectId:c.orderId}}))return {...display(op),ledgerReconciled:false,reason:'Existing refund requires review'};
    return reconcileCardLoss(op,c,result.refundCents,result.status);
  }
  if(result.resolution==='declined'&&result.refundCents===0)return {...display(await prisma.sandboxFinanceOperation.update({where:{id:op.id},data:{state:'COMPLETED',evidence:{providerStatus:result.status,resolution:result.resolution,ledgerReconciled:true,appliedCents:0}}})),ledgerReconciled:true};
  return {...display(op),ledgerReconciled:false,reason:'Provider resolution requires review'};
}
