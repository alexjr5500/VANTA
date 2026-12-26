import {PrismaClient} from '@prisma/client';
import {createStripeSandboxEvidenceReader} from './services/funding-stripe-evidence.candidate';

/** Operator-only acceptance command. Use a dedicated NON-production sandbox
 * with a previously completed Stripe test coin order. The only database
 * transaction is READ ONLY. Never supply the key in arguments or print it.
 * Exit nonzero on mismatch, no money mutation. */
async function main(){
  const url=process.env.VANTA_FINANCE_SANDBOX_DATABASE_URL;
  const key=process.env.VANTA_STRIPE_RECONCILIATION_TEST_KEY;
  const account=process.env.VANTA_STRIPE_RECONCILIATION_ACCOUNT;
  const orderId=process.env.VANTA_STRIPE_RECONCILIATION_TEST_ORDER_ID;
  if(process.env.NODE_ENV==='production'||!url||!key||!account||!orderId||url===process.env.DATABASE_URL){
    console.error('Use an isolated sandbox database and dedicated Stripe restricted test credential; no production or default database.');
    process.exitCode=1;return;
  }
  // Validate credential type before connecting to any database.
  const read=createStripeSandboxEvidenceReader(key,account);
  const db=new PrismaClient({datasources:{db:{url}},log:[]});
  try{
    const result=await db.$transaction(async tx=>{
      await tx.$executeRaw`SET TRANSACTION READ ONLY`;
      const order=await tx.purchaseOrder.findFirst({where:{id:orderId,provider:'stripe',paymentMode:'test',paymentMethod:'stripe-card'},
        select:{id:true,userId:true,provider:true,paymentMethod:true,paymentMode:true,currency:true,status:true,coins:true,amount:true,
          providerOrderId:true,providerReference:true,confirmedAt:true,refundedAt:true}});
      if(!order)throw new Error('Missing completed sandbox order');
      const card=await tx.shopCardCheckout.findUnique({where:{orderId},select:{id:true,orderId:true,payerId:true,product:true,amountCents:true,
        sessionId:true,paymentIntentId:true,paidAt:true,settledAt:true}});
      if(!card)throw new Error('Missing sandbox checkout claim');
      return {order,card};
    });
    const evidence=await read(result.order,result.card);
    // Safe summary only, not raw order/session IDs, account, secret, or response.
    console.log(JSON.stringify({provider:'stripe',mode:'test',status:evidence.status,
      grossCents:evidence.grossCents,feeCents:evidence.feeCents,netProviderBalanceCents:evidence.netProviderBalanceCents,
      refundCents:evidence.successfulRefundCents,lostDisputeCents:evidence.lostDisputeCents,cashEligibleCents:0,
      observedAt:evidence.observedAt},null,2));
  }finally{await db.$disconnect();}
}
main().catch(()=>{console.error('Stripe sandbox acceptance failed; check read-only access, key permissions, account and completed test checkout.');process.exitCode=1;});
