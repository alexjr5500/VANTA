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
    console.log(JSON.stringify({version:evidence.version,provider:'stripe',mode:'test',status:evidence.status,
      purchaseCurrency:evidence.purchaseCurrency,grossCents:evidence.grossCents,
      settlementCurrency:evidence.settlementCurrency,settlementGrossMinor:evidence.settlementGrossMinor,
      settlementFeeMinor:evidence.settlementFeeMinor,settlementNetMinor:evidence.settlementNetMinor,
      settlementExchangeRate:evidence.settlementExchangeRate,
      refundCents:evidence.successfulRefundCents,lostDisputeCents:evidence.lostDisputeCents,cashEligibleCents:0,
      observedAt:evidence.observedAt},null,2));
  }finally{await db.$disconnect();}
}
main().catch((error:unknown)=>{
  // Fixed diagnostics only: never output a raw SDK, DB or provider message.
  const reason=error instanceof Error?error.message:'';
  switch(reason){
    case 'Stripe balance transaction does not match captured charge':
      console.error('STRIPE_EVIDENCE_BALANCE_MISMATCH');break;
    case 'Unsupported Stripe sandbox settlement currency':
      console.error('STRIPE_EVIDENCE_UNSUPPORTED_SETTLEMENT_CURRENCY');break;
    case 'Stripe balance FX amount does not match captured charge':
      console.error('STRIPE_EVIDENCE_FX_AMOUNT_MISMATCH');break;
    case 'Stripe sandbox evidence retrieval failed':
      console.error('STRIPE_EVIDENCE_GET_FAILED');break;
    default:console.error('STRIPE_EVIDENCE_ACCEPTANCE_FAILED');
  }
  process.exitCode=1;
});
