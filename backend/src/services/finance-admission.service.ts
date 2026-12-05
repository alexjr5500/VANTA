import type { Prisma } from '@prisma/client';
import { monetizationPaused } from '../config/monetization-launch.config';
export function financeLimits() {
 const perOrder=Number(process.env.VANTA_FINANCE_MAX_ORDER_CENTS||''),daily=Number(process.env.VANTA_FINANCE_DAILY_USER_CENTS||''),globalDaily=Number(process.env.VANTA_FINANCE_DAILY_GLOBAL_CENTS||''),pending=Number(process.env.VANTA_FINANCE_MAX_OPEN_INVOICES||'');
 if(monetizationPaused()||process.env.VANTA_FINANCE_POLICY_APPROVED!=='true'||process.env.VANTA_FINANCE_EMERGENCY_HALT==='true'||![perOrder,daily,globalDaily,pending].every(Number.isSafeInteger)||perOrder<1||daily<perOrder||globalDaily<daily||globalDaily>2147483647||pending<1||pending>20)return null;
 return {perOrder,daily,globalDaily,pending};
}
export function assertFinanceAmounts(amount:number,usage:{userCents:number;globalCents:number;open:number},limits:NonNullable<ReturnType<typeof financeLimits>>){
 if(!Number.isSafeInteger(amount)||amount<=0||amount>limits.perOrder||usage.userCents+amount>limits.daily||usage.globalCents+amount>limits.globalDaily||usage.open>=limits.pending)throw new Error('Financial policy limit reached');
}
export async function admitCryptoInvoice(tx:Prisma.TransactionClient,payer:string,amountUsd:number) {
 const limits=financeLimits();if(!limits)throw new Error('Financial release policy not configured');
 // One transaction-level lock serializes actual invoice admission across workers.
 await tx.$queryRaw`SELECT 1::int AS locked FROM (SELECT pg_advisory_xact_lock(8675311)) AS finance_lock`;
 const user=await tx.user.findUnique({where:{id:payer},select:{status:true}});
 if(user?.status!=='ACTIVE')throw new Error('Payer unavailable');
 const wallet=await tx.wallet.findUnique({where:{userId:payer},select:{isFrozen:true}});
 if(wallet?.isFrozen)throw new Error('Wallet unavailable');
 const cents=Math.round(amountUsd*100);
 if(Math.abs(cents/100-amountUsd)>1e-8)throw new Error('Invalid invoice price');
 const day=new Date();day.setUTCHours(0,0,0,0);
 const [row]=await tx.$queryRaw<Array<{userCents:string;globalCents:string;open:number}>>`
  SELECT COALESCE(SUM(CASE WHEN i."payerId"=${payer} THEN ROUND(o.amount::numeric*100) ELSE 0 END),0)::text AS "userCents",
  COALESCE(SUM(ROUND(o.amount::numeric*100)),0)::text AS "globalCents",
  COUNT(*) FILTER (WHERE i."payerId"=${payer} AND i."settledAt" IS NULL AND i."expiresAt">NOW())::int AS "open"
  FROM "ShopCryptoInvoice" i JOIN (
   SELECT id,amount,'coins' AS product FROM "PurchaseOrder"
   UNION ALL SELECT id,amount,'badge' AS product FROM "VerificationPurchase"
  ) o ON o.id=i."orderId" AND o.product=i.product WHERE i."createdAt">=${day} OR i."expiresAt">NOW()
 `;
 assertFinanceAmounts(cents,{userCents:Number(row.userCents),globalCents:Number(row.globalCents),open:row.open},limits);
}
