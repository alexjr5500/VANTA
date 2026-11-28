import { randomUUID } from 'crypto';
import type { Prisma, SandboxFinanceOperation } from '@prisma/client';
import { prisma } from '../prisma';
import { walletService } from './wallet.service';
import { WITHDRAWAL_FEE_RATE } from '../config/wallet.config';
import { assertWiseCreatorSandbox,cents,uuid,positiveId,createWiseSandboxBeneficiary,prepareWiseTransfer,createWiseDraft,inspectWiseDraft,simulateWiseCreatorTransfer } from './sandbox-finance-provider.service';

function evidence(op:SandboxFinanceOperation):Record<string,any>{
 if(!op.evidence||typeof op.evidence!=='object'||Array.isArray(op.evidence))throw new Error('Missing operation evidence');
 return op.evidence as Record<string,any>;
}
function output(op:SandboxFinanceOperation){
 const e=op.evidence&&typeof op.evidence==='object'&&!Array.isArray(op.evidence)?op.evidence as Record<string,any>:{};
 return {id:op.id,kind:op.kind,state:op.state,amountCents:op.kind==='WISE_BENEFICIARY'?null:op.amountCents,currency:op.currency,targetCurrency:e.target||null,targetAmount:e.targetAmount??null,fee:e.fee??null,platformFeeCents:e.platformFeeCents??null,expiresAt:e.expiresAt??null,providerStatus:e.providerStatus??null,simulated:true,funded:false};
}
async function creator(tx:Prisma.TransactionClient,userId:string){
 const user=await tx.user.findUnique({where:{id:userId},select:{status:true,emailVerified:true}});
 const member=await tx.creatorMembership.findUnique({where:{userId}});
 if(user?.status!=='ACTIVE'||!user.emailVerified||member?.status!=='ACTIVE'||member.endDate<=new Date())throw new Error('Eligible creator required');
}
export function sandboxPayoutAmounts(gross:unknown){
 const grossCents=cents(gross);
 const platformFeeCents=Math.round(grossCents*WITHDRAWAL_FEE_RATE);
 const sourceCents=grossCents-platformFeeCents;
 if(sourceCents<2000)throw new Error('Net payout below sandbox minimum');
 return {grossCents,platformFeeCents,sourceCents};
}
export async function registerCreatorSandboxBank(userId:string,input:Record<string,unknown>){
 assertWiseCreatorSandbox();
 const target=String(input.targetCurrency||'');
 if(input.syntheticConsent!==true||!['EUR','GBP'].includes(target))throw new Error('Use only synthetic sandbox bank details');
 const op=await walletService.withSandboxPayoutAuthorization(userId,input.pinCode,input.twoFactorCode,async tx=>{
   await creator(tx,userId);
   const existing=await tx.sandboxFinanceOperation.findFirst({where:{kind:'WISE_BENEFICIARY',ownerId:userId,currency:target}});
   if(existing)return existing;
   return tx.sandboxFinanceOperation.create({data:{id:randomUUID(),kind:'WISE_BENEFICIARY',subjectId:userId,ownerId:userId,actorId:userId,amountCents:1,currency:target,state:'DISPATCHING',evidence:{target,synthetic:true}}});
 });
 if(op.state!=='DISPATCHING')return output(op);
 // A stable operation owns the only outbound registration attempt.
 const claim=await prisma.sandboxFinanceOperation.updateMany({where:{id:op.id,state:'DISPATCHING'},data:{state:'RECONCILIATION'}});
 if(claim.count!==1)throw new Error('Recipient creation requires reconciliation');
 const result=await createWiseSandboxBeneficiary(target);
 return output(await prisma.sandboxFinanceOperation.update({where:{id:op.id},data:{state:'COMPLETED',providerId:String(result.recipientId)}}));
}
export async function creatorSandboxQuote(userId:string,input:Record<string,unknown>){
 assertWiseCreatorSandbox();await creator(prisma,userId);
 const bank=await prisma.sandboxFinanceOperation.findFirst({where:{id:uuid(input.beneficiaryId),kind:'WISE_BENEFICIARY',ownerId:userId,state:'COMPLETED',providerId:{not:null}}});
 if(!bank?.providerId)throw new Error('Owned beneficiary required');
 const {grossCents,platformFeeCents,sourceCents}=sandboxPayoutAmounts(input.amountCents);
 const id=randomUUID();
 const q=await prepareWiseTransfer(sourceCents,bank.currency,positiveId(bank.providerId),id);
 const result=await prisma.sandboxFinanceOperation.create({data:{id,kind:'WISE_PAYOUT',subjectId:bank.id,ownerId:userId,actorId:userId,amountCents:grossCents,currency:'USD',state:'QUOTED',evidence:{...q,platformFeeCents,sourceCents}}});
 return output(result);
}
export async function reserveCreatorSandboxPayout(userId:string,id:string,input:Record<string,unknown>){
 assertWiseCreatorSandbox();id=uuid(id);
 if(input.confirm!==true)throw new Error('Quote confirmation required');
 return walletService.withSandboxPayoutAuthorization(userId,input.pinCode,input.twoFactorCode,async tx=>{
   await creator(tx,userId);
   const op=await tx.sandboxFinanceOperation.findFirst({where:{id,kind:'WISE_PAYOUT',ownerId:userId}});
   if(!op)throw new Error('Quote unavailable');
   if(op.state!=='QUOTED')return output(op);
   if(Date.parse(evidence(op).expiresAt)<=Date.now())throw new Error('Quote expired');
   const bank=await tx.sandboxFinanceOperation.findFirst({where:{id:op.subjectId,ownerId:userId,kind:'WISE_BENEFICIARY',state:'COMPLETED',providerId:String(evidence(op).recipientId)}});
   if(!bank)throw new Error('Beneficiary changed');
   if(await tx.withdrawal.findFirst({where:{userId,status:{in:['PENDING','PROCESSING','APPROVED','PAYOUT_RESERVED']}}})||
      await tx.sandboxFinanceOperation.findFirst({where:{ownerId:userId,kind:'WISE_PAYOUT',state:{in:['RESERVED','DISPATCHING','SUBMITTED','RECONCILIATION','SIMULATED_SENT']}}}))throw new Error('Pending payout exists');
   const wallet=await tx.wallet.findUniqueOrThrow({where:{userId}});
   const amount=op.amountCents/100;
   if(wallet.isFrozen||wallet.earningsBalance<amount)throw new Error('Insufficient eligible earnings');
   const debit=await tx.wallet.updateMany({where:{id:wallet.id,isFrozen:false,earningsBalance:wallet.earningsBalance},data:{earningsBalance:{decrement:amount}}});
   if(debit.count!==1)throw new Error('Wallet changed');
   await tx.walletTransaction.create({data:{walletId:wallet.id,userId,type:'WISE_SANDBOX_WITHDRAWAL',currency:'USD',amount,fee:evidence(op).platformFeeCents/100,balanceBefore:wallet.earningsBalance,balance:wallet.earningsBalance-amount,status:'PENDING',description:'Sandbox earnings reservation — no real payout',reference:op.id}});
   return output(await tx.sandboxFinanceOperation.update({where:{id},data:{state:'RESERVED'}}));
 });
}
function expected(op:SandboxFinanceOperation){
 const e=evidence(op);
 return {recipientId:positiveId(e.recipientId),quoteId:uuid(e.quoteId),operationId:op.id,target:String(e.target)};
}
async function payout(id:string){
 const op=await prisma.sandboxFinanceOperation.findFirst({where:{id:uuid(id),kind:'WISE_PAYOUT'}});
 if(!op)throw new Error('Sandbox payout unavailable');
 return op;
}
export async function dispatchCreatorSandboxPayout(id:string){
 assertWiseCreatorSandbox();const op=await payout(id);
 if(op.state!=='RESERVED')return output(op);
 if(Date.parse(evidence(op).expiresAt)<=Date.now())throw new Error('Quote expired; cancel reservation');
 const claim=await prisma.sandboxFinanceOperation.updateMany({where:{id:op.id,state:'RESERVED'},data:{state:'DISPATCHING'}});
 if(claim.count!==1)throw new Error('Payout already dispatched');
 try{
   const result=await createWiseDraft(expected(op));
   return output(await prisma.sandboxFinanceOperation.update({where:{id:op.id},data:{providerId:result.providerId,state:'SUBMITTED',evidence:{...evidence(op),providerStatus:result.status}}}));
 }catch(error){await prisma.sandboxFinanceOperation.updateMany({where:{id:op.id,state:'DISPATCHING'},data:{state:'RECONCILIATION'}});throw error;}
}
export async function recoverCreatorSandboxPayout(id:string){
 assertWiseCreatorSandbox();const op=await payout(id);
 if(!op.providerId){
   // Wise uses a stable customerTransactionId: retry the SAME transfer draft only.
   if(evidence(op).cancelBeforeDispatch===true)return applyPayoutStatus(op,'cancelled');
   if(!['DISPATCHING','RECONCILIATION'].includes(op.state))return output(op);
   const result=await createWiseDraft(expected(op));
   const updated=await prisma.sandboxFinanceOperation.updateMany({where:{id:op.id,providerId:null,state:{in:['DISPATCHING','RECONCILIATION']}},data:{providerId:result.providerId,state:'SUBMITTED',evidence:{...evidence(op),providerStatus:result.status}}});
   if(updated.count!==1)throw new Error('Payout changed; refresh');
 }
 return trackCreatorSandboxPayout(id);
}
export function sandboxPayoutOutcome(status:string):'RELEASE'|'SENT'|'HOLD'{
 return ['cancelled','funds_refunded'].includes(status)?'RELEASE':status==='outgoing_payment_sent'?'SENT':'HOLD';
}
async function applyPayoutStatus(op:SandboxFinanceOperation,status:string){
 return prisma.$transaction(async tx=>{
   await tx.$queryRaw`SELECT "id" FROM "Wallet" WHERE "userId"=${op.ownerId} FOR UPDATE`;
   const current=await tx.sandboxFinanceOperation.findUniqueOrThrow({where:{id:op.id}});
   if(current.state==='RELEASED')return output(current);
   if(current.providerId!==op.providerId||!['SUBMITTED','SIMULATED_SENT','RECONCILIATION','RESERVED'].includes(current.state))throw new Error('Payout state changed');
   const e={...evidence(current),providerStatus:status};
   const outcome=sandboxPayoutOutcome(status);
   if(outcome==='RELEASE'){
     const ledger=await tx.walletTransaction.updateMany({where:{reference:op.id,userId:op.ownerId,type:'WISE_SANDBOX_WITHDRAWAL',currency:'USD',status:{in:['PENDING','SIMULATED_SENT']},amount:op.amountCents/100},data:{status:'CANCELLED'}});
     if(ledger.count!==1)throw new Error('Reservation missing or already released');
     const wallet=await tx.wallet.findUniqueOrThrow({where:{userId:op.ownerId}});
     const amount=op.amountCents/100;
     await tx.wallet.update({where:{id:wallet.id},data:{earningsBalance:{increment:amount}}});
     await tx.walletTransaction.create({data:{walletId:wallet.id,userId:op.ownerId,type:'WISE_SANDBOX_RELEASE',currency:'USD',amount,fee:0,balanceBefore:wallet.earningsBalance,balance:wallet.earningsBalance+amount,status:'COMPLETED',reference:op.id,description:'Sandbox payout reservation returned'}});
     return output(await tx.sandboxFinanceOperation.update({where:{id:op.id},data:{state:'RELEASED',evidence:e}}));
   }
   if(outcome==='SENT'&&current.state!=='SIMULATED_SENT'){
     const ledger=await tx.walletTransaction.updateMany({where:{reference:op.id,userId:op.ownerId,type:'WISE_SANDBOX_WITHDRAWAL',currency:'USD',status:'PENDING'},data:{status:'SIMULATED_SENT'}});
     if(ledger.count!==1)throw new Error('Reservation missing');
     return output(await tx.sandboxFinanceOperation.update({where:{id:op.id},data:{state:'SIMULATED_SENT',evidence:e}}));
   }
   return output(await tx.sandboxFinanceOperation.update({where:{id:op.id},data:{evidence:e}}));
 });
}
export async function trackCreatorSandboxPayout(id:string,userId?:string){
 assertWiseCreatorSandbox();const op=await payout(id);
 if(userId&&op.ownerId!==userId)throw new Error('Payout unavailable');
 if(!op.providerId||op.state==='RELEASED')return output(op);
 const r=await inspectWiseDraft(op.providerId,expected(op));
 return applyPayoutStatus(op,r.status);
}
export async function cancelCreatorSandboxReservation(userId:string,id:string){
 assertWiseCreatorSandbox();const op=await payout(id);
 if(op.ownerId!==userId||op.providerId)throw new Error('Only unsent reservation can be cancelled');
 if(op.state==='RECONCILIATION'&&evidence(op).cancelBeforeDispatch===true)return applyPayoutStatus(op,'cancelled');
 if(op.state!=='RESERVED')throw new Error('Only unsent reservation can be cancelled');
 // Serialize with dispatch via conditional claim. No release after ambiguous submission.
 const claim=await prisma.sandboxFinanceOperation.updateMany({where:{id:op.id,state:'RESERVED',providerId:null},data:{state:'RECONCILIATION',evidence:{...evidence(op),cancelBeforeDispatch:true}}});
 if(claim.count!==1)throw new Error('Payout changed');
 return applyPayoutStatus({...op,state:'RECONCILIATION'},'cancelled');
}
export async function simulateCreatorSandboxPayout(id:string,next:unknown){
 assertWiseCreatorSandbox();const op=await payout(id);
 if(!op.providerId||!['SUBMITTED','SIMULATED_SENT'].includes(op.state))throw new Error('Payout unavailable');
 const r=await simulateWiseCreatorTransfer(op.providerId,expected(op),next);
 return applyPayoutStatus(op,r.status);
}
export async function listCreatorSandboxPayouts(userId:string){
 assertWiseCreatorSandbox();
 const rows=await prisma.sandboxFinanceOperation.findMany({where:{ownerId:userId,kind:{in:['WISE_BENEFICIARY','WISE_PAYOUT']}},orderBy:{createdAt:'desc'},take:50});
 return rows.map(output);
}
