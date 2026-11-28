import { verifySpecialOutgoing,canonicalTreasuryAddress } from './shop-treasury-chain.service';
import { tronBase58Address } from '../config/tron-address';
import { tonRawAddress } from '../config/ton-address';
import type { BlockchainNetworkConfig } from '../config/blockchain-networks.config';
import { prisma } from '../prisma';
import { appendAuditLog } from '../security/auditLog';
import { treasuryHash } from '../config/shop-treasury-hash';
import { shopLiveCryptoEnabled,shopCryptoAddresses } from '../config/shop-crypto.config';
import { twoFactorAuth } from '../security/twoFactorAuth';
import { blockchainTxVerifier } from './blockchain-verifier.service';
import { getBlockchainNetwork,getMinBlockchainConfirmations } from '../config/blockchain-networks.config';

const unfulfilled=['PENDING','PROCESSING','PAID','EXPIRED'];
const refundable=[...unfulfilled,'REFUND_PENDING'];
export function refundSender(network:string,value:unknown):string|null {
 if(network==='usdt-trc20')return tronBase58Address(value);
 if(network==='gram-ton')return tonRawAddress(value);
 return typeof value==='string'?canonicalTreasuryAddress(network,value.toLowerCase()):null;
}
async function refundRpc(chain:BlockchainNetworkConfig,method:string,params:unknown[]){
 const response=await fetch(chain.rpcUrl,{method:'POST',redirect:'error',signal:AbortSignal.timeout(8000),headers:{'Content-Type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:'vanta-refund',method,params})});
 if(!response.ok)throw new Error('Refund chain unavailable');const body=await response.json();if(body.error||body.result===undefined)throw new Error('Refund chain unavailable');return body.result as unknown;
}
export async function openShopCryptoCase(payerId:string,orderId:string,input:Record<string,unknown>){
 const kind=input.kind==='REFUND'?'REFUND':input.kind==='RECONCILIATION'?'RECONCILIATION':null;
 const reason=typeof input.reason==='string'?input.reason.trim():'';
 if(!kind||reason.length<10||reason.length>500)throw new Error('Describe the payment issue in 10–500 characters');
 return prisma.$transaction(async tx=>{
  const i=await tx.shopCryptoInvoice.findFirst({where:{payerId,orderId}});
  if(!i)throw new Error('Invoice unavailable');
  await tx.$queryRaw`SELECT "id" FROM "ShopCryptoInvoice" WHERE "id" = ${i.id} FOR UPDATE`;
  const reportedHash=input.txHash==null||input.txHash===''?null:treasuryHash(i.network,input.txHash);
  if(input.txHash&&!reportedHash)throw new Error('Invalid transaction hash');
  const current=await tx.shopCryptoCase.findUnique({where:{invoiceId:i.id}});
  if(current)return current;
  const record=await tx.shopCryptoCase.create({data:{invoiceId:i.id,kind,reason,reportedHash}});
  await appendAuditLog(tx,{userId:payerId,action:'SHOP_CRYPTO_CASE_OPENED',metadata:{caseId:record.id,invoiceId:i.id,kind}});
  return record;
 });
}
export async function listShopCryptoCases(cursor?:string){
 const rows=await prisma.shopCryptoCase.findMany({orderBy:{id:'asc'},take:51,...(cursor?{cursor:{id:cursor},skip:1}:{}),include:{invoice:{select:{orderId:true,payerId:true,product:true,network:true,address:true,amountAtomic:true,transactionHash:true,paymentSender:true,verifiedAt:true,settledAt:true,treasuryTransfer:{select:{status:true}}}}}});
 return {cases:rows.slice(0,50).map(c=>({...c,invoice:{...c.invoice,paymentSender:refundSender(c.invoice.network,c.invoice.paymentSender)}})),nextCursor:rows.length>50?rows[49].id:null};
}
async function stepUp(actor:string,code:unknown){
 if(typeof code!=='string'||!/^\d{6}$/.test(code))throw new Error('Fresh authenticator code required');
 const user=await prisma.user.findUnique({where:{id:actor},select:{role:true,status:true,twoFactorEnabled:true}});
 if(!user?.twoFactorEnabled||user.status!=='ACTIVE'||!['CEO','SUPER_ADMIN'].includes(user.role))throw new Error('Authorization unavailable');
 const verified=await twoFactorAuth.verifyLogin(actor,code);
 if(!verified.valid||verified.isBackupCode)throw new Error('Invalid authenticator code');
}
export async function reviewShopCryptoCase(actor:string,id:string,input:Record<string,unknown>){
 const action=input.action, note=typeof input.note==='string'?input.note.trim():'';
 if(!['REVIEW','REJECT','RESOLVE','AUTHORIZE_REFUND'].includes(String(action))||note.length<10||note.length>500)throw new Error('Review action and reason required');
 await stepUp(actor,input.code);
 return prisma.$transaction(async tx=>{
  const record=await tx.shopCryptoCase.findUnique({where:{id},include:{invoice:true}});
  if(!record||!['OPEN','REVIEWING'].includes(record.status))throw new Error('Case not reviewable');
  const i=record.invoice;
  await tx.$queryRaw`SELECT "id" FROM "ShopCryptoInvoice" WHERE "id" = ${i.id} FOR UPDATE`;
  const fresh=await tx.shopCryptoInvoice.findUniqueOrThrow({where:{id:i.id}});
  let data:{status:string;reviewedBy:string;reviewNote:string;refundDestination?:string;refundAuthorizedAt?:Date}={status:action==='REVIEW'?'REVIEWING':action==='REJECT'?'REJECTED':'RESOLVED',reviewedBy:actor,reviewNote:note};
  if(action==='RESOLVE' && record.kind==='REFUND')throw new Error('Refund cannot be marked resolved without verified outgoing payment');
  if(action==='AUTHORIZE_REFUND'){
   const sender=refundSender(fresh.network,fresh.paymentSender);
   if(!shopLiveCryptoEnabled()||process.env.VANTA_SHOP_EXTERNAL_REFUNDS_ENABLED!=='true'||record.kind!=='REFUND'||!getBlockchainNetwork(fresh.network)||!fresh.verifiedAt||!fresh.transactionHash||!sender||sender===fresh.address||input.destination!==sender||input.senderOwnershipReviewed!==true)throw new Error('Refund requires verified payment and reviewed original sender');
   if(shopCryptoAddresses(fresh.network).includes(sender)||await tx.shopCryptoInvoice.findUnique({where:{address:sender}}))throw new Error('Original sender is a VANTA invoice address');
   if(['eth-erc20','usdt-trc20','gram-ton'].includes(fresh.network)&&process.env.VANTA_SHOP_SPECIAL_REFUNDS_REVIEWED!=='true')throw new Error('Special-network refunds require separate release approval');
   if(await tx.shopTreasuryTransfer.findUnique({where:{invoiceId:i.id}}))throw new Error('Treasury transfer exists; reconcile externally');
   const order=fresh.product==='coins'?await tx.purchaseOrder.findUnique({where:{id:fresh.orderId}}):await tx.verificationPurchase.findUnique({where:{id:fresh.orderId}});
   if(!order||order.userId!==fresh.payerId||order.paymentMode!=='live'||(!unfulfilled.includes(order.status)&&order.status!=='COMPLETED'))throw new Error('Order unavailable');
   if(order.status==='COMPLETED'){
    // Reserve the entitlement BEFORE any external payment, atomically with
    // authorization. No cancellation/recredit while a broadcast is uncertain.
    if(!fresh.settledAt||process.env.VANTA_SHOP_FULFILLED_REFUNDS_REVIEWED!=='true')throw new Error('Fulfilled refund review required');
    const recipient=order.recipientUserId||order.userId;
    if(fresh.product==='coins'){
     const coin=await tx.purchaseOrder.findUniqueOrThrow({where:{id:fresh.orderId}});
     const wallet=await tx.wallet.findUnique({where:{userId:recipient}});
     if(!wallet||wallet.isFrozen||!Number.isSafeInteger(coin.coins)||coin.coins<=0||wallet.coinBalance-wallet.lockedCoins<coin.coins)throw new Error('Insufficient spendable coins for full reversal');
     const claim=await tx.wallet.updateMany({where:{id:wallet.id,isFrozen:false,coinBalance:wallet.coinBalance,lockedCoins:wallet.lockedCoins,totalCoinsPurchased:{gte:coin.coins}},data:{coinBalance:{decrement:coin.coins},totalCoinsPurchased:{decrement:coin.coins}}});
     if(claim.count!==1)throw new Error('Wallet changed; retry review');
     await tx.walletTransaction.create({data:{walletId:wallet.id,userId:recipient,type:'REFUND',currency:'VANTA',amount:-coin.coins,fee:0,balanceBefore:wallet.coinBalance,balance:wallet.coinBalance-coin.coins,status:'COMPLETED',reference:coin.id,description:'Coin entitlement reversed for authorized external refund',metadata:JSON.stringify({caseId:id,payerId:order.userId})}});
    }else{
     const badgeOrder=await tx.verificationPurchase.findUniqueOrThrow({where:{id:fresh.orderId}});
     await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${recipient} FOR UPDATE`;
     const badge=await tx.verificationBadge.findUnique({where:{userId:recipient}});
     // Do not revoke earlier paid periods, moderated or superseded badges.
     if(!badge||badge.status!=='ACTIVE'||badge.sourcePurchaseId!==badgeOrder.id||!badgeOrder.confirmedAt||badge.grantedAt.getTime()>badgeOrder.confirmedAt.getTime()+1000||!badge.expiresAt||badge.expiresAt<=new Date())throw new Error('Badge overlap or entitlement changed; manual review required');
     const revoked=await tx.verificationBadge.updateMany({where:{id:badge.id,status:'ACTIVE',sourcePurchaseId:badgeOrder.id},data:{status:'REVOKED',revokedAt:new Date(),revokedBy:actor,revokeReason:'Authorized external refund'}});
     if(revoked.count!==1)throw new Error('Badge changed');
     if(badge.badgeType==='GOLD'){
      const member=await tx.creatorMembership.findUnique({where:{userId:recipient}});
      if(!member||member.status!=='ACTIVE'||member.paymentMethod!==fresh.network||member.paymentTxHash!==badgeOrder.providerReference||member.startDate.getTime()>badgeOrder.confirmedAt.getTime()+1000)throw new Error('Membership overlap or changed');
      await tx.creatorMembership.update({where:{id:member.id},data:{status:'CANCELLED',autoRenew:false,cancelledAt:new Date()}});
     }
     await tx.verificationHistory.create({data:{userId:recipient,action:'BADGE_REVOKED_REFUND',performedBy:actor,details:JSON.stringify({caseId:id,purchaseId:badgeOrder.id})}});
    }
    const where={id:fresh.orderId,status:'COMPLETED',paymentMode:'live'};
    const reserved=fresh.product==='coins'?await tx.purchaseOrder.updateMany({where,data:{status:'REFUND_PENDING'}}):await tx.verificationPurchase.updateMany({where,data:{status:'REFUND_PENDING'}});
    if(reserved.count!==1)throw new Error('Order changed');
   }else if(fresh.settledAt)throw new Error('Inconsistent fulfilled state');
   data={...data,status:'REFUND_AUTHORIZED',refundDestination:sender,refundAuthorizedAt:new Date()};
  }
  const claim=await tx.shopCryptoCase.updateMany({where:{id,status:record.status},data});
  if(claim.count!==1)throw new Error('Case changed');
  await appendAuditLog(tx,{userId:actor,action:'SHOP_CRYPTO_CASE_'+String(action),severity:'CRITICAL',metadata:{caseId:id,invoiceId:i.id,note,status:data.status,destination:data.refundDestination}});
  return tx.shopCryptoCase.findUniqueOrThrow({where:{id}});
 });
}
export async function verifyShopCryptoRefund(actor:string,id:string,input:Record<string,unknown>){
 const record=await prisma.shopCryptoCase.findUnique({where:{id},include:{invoice:true}});
 if(!record||record.status!=='REFUND_AUTHORIZED'||!record.refundDestination||!record.refundAuthorizedAt)throw new Error('No authorized refund');
 const i=record.invoice,network=getBlockchainNetwork(i.network),hash=treasuryHash(i.network,input.txHash);
 if(!network||!hash||hash===i.transactionHash||!i.verifiedAt)throw new Error('Invalid refund evidence');
 await stepUp(actor,input.code);
 const amount=Number(BigInt(i.amountAtomic))/Number(BigInt(10)**BigInt(network.tokenDecimals));
 let proof:Record<string,unknown>;
 if(network.native||network.tron||network.ton){
  const fee=await verifySpecialOutgoing({network:i.network,source:i.address,destination:record.refundDestination,amountAtomic:i.amountAtomic,transactionHash:hash,dispatchStartedAt:record.refundAuthorizedAt,maxFeeAtomic:null,invoice:i},network,refundRpc);
  proof={verified:true,txHash:hash,feeAtomic:fee.toString(),network:i.network};
 }else{
  const verified=await blockchainTxVerifier.verifyTransaction({network:i.network,txHash:hash,expectedRecipient:record.refundDestination,expectedSender:i.address,expectedAmountUsd:amount,expectedAtomicAmount:i.amountAtomic,notBefore:new Date(Math.floor(record.refundAuthorizedAt.getTime()/1000)*1000),notAfter:new Date(),minConfirmations:Math.max(12,getMinBlockchainConfirmations())});
  if(!verified.verified||verified.txHash.toLowerCase()!==hash||verified.sender?.toLowerCase()!==i.address)throw new Error('Refund proof mismatch');
  proof={...verified};
 }
 return prisma.$transaction(async tx=>{
  await tx.$queryRaw`SELECT "id" FROM "ShopCryptoInvoice" WHERE "id" = ${i.id} FOR UPDATE`;
  const fresh=await tx.shopCryptoInvoice.findUniqueOrThrow({where:{id:i.id}});
  if(fresh.transactionHash!==i.transactionHash||await tx.shopTreasuryTransfer.findUnique({where:{invoiceId:i.id}}))throw new Error('Invoice changed; reconcile externally');
  if(await tx.shopCryptoInvoice.findFirst({where:{network:i.network,transactionHash:hash}}))throw new Error('Refund hash belongs to incoming payment');
  const data={status:'REFUNDED',refundedAt:new Date(),refundedBy:actor,refundReason:record.reviewNote||'Verified crypto refund'};
  const where={id:i.orderId,userId:i.payerId,paymentMode:'live',status:{in:fresh.settledAt?['REFUND_PENDING']:refundable}};
  const order=i.product==='coins'?await tx.purchaseOrder.updateMany({where,data}):await tx.verificationPurchase.updateMany({where,data});
  if(order.count!==1)throw new Error('Order changed; reconcile externally');
  const claim=await tx.shopCryptoCase.updateMany({where:{id,status:'REFUND_AUTHORIZED',refundHash:null},data:{status:'REFUNDED',refundHash:hash,reviewedBy:actor}});
  if(claim.count!==1)throw new Error('Refund already recorded');
  await appendAuditLog(tx,{userId:actor,action:'SHOP_CRYPTO_REFUND_VERIFIED',severity:'CRITICAL',metadata:{caseId:id,invoiceId:i.id,proof}});
  return tx.shopCryptoCase.findUniqueOrThrow({where:{id}});
 });
}
