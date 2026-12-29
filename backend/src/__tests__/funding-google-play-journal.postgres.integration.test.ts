import {PrismaClient} from '@prisma/client';
import {createHash,randomUUID} from 'node:crypto';
import {FundingLedgerPrototype} from './helpers/funding-ledger.prototype';
import {FundingLedgerLocking} from '../services/funding-ledger-locking';
import {observeGooglePlayCoinOrder} from './helpers/funding-google-play-journal.prototype';
import type {PlayCoinBinding,PlayPurchaseEvidence,PlayReportArchive} from '../services/funding-google-play-evidence.candidate';

const sha=(v:string|Buffer)=>createHash('sha256').update(v).digest('hex');
const header='Description,Transaction Date,Transaction Time,Transaction Type,Refund Type,Package ID,Product Type,SKU ID,Buyer Currency,Amount (Buyer Currency),Merchant Currency,Amount (Merchant Currency)';
const url=process.env.VANTA_CI_FINANCE_DATABASE_URL;
(url?describe:describe.skip)('durable Play evidence against disposable VANTA orders',()=>{
  let ledger:FundingLedgerPrototype,db:PrismaClient,locking:FundingLedgerLocking;
  const users:string[]=[];
  beforeAll(async()=>{ledger=new FundingLedgerPrototype(url!);db=new PrismaClient({datasources:{db:{url:url!}}});
    locking=new FundingLedgerLocking(ledger.schema);await ledger.open();},30000);
  afterAll(async()=>{try{if(db)await db.user.deleteMany({where:{id:{in:users}}});}
    finally{try{if(ledger)await ledger.close();}finally{if(db)await db.$disconnect();}}},30000);
  let sequence=0;
  async function setup(){
    const n=String(++sequence).padStart(5,'0'),id='play_'+randomUUID(),owner='owner_'+randomUUID(),googleOrderId='GPA.1234-5678-9012-'+n;
    const productId='coins_ci',accountBinding='synthetic_'+n+'_account',tokenDigest=sha('token-'+id);
    const binding:PlayCoinBinding={orderId:id,googleOrderId,productId,accountBinding,tokenDigest,quantity:1,grossUsdCents:1000};
    users.push(owner);
    await db.user.create({data:{id:owner,username:owner,dateOfBirth:new Date('1990-01-01')}});
    const wallet=await db.wallet.create({data:{userId:owner,coinBalance:1000,earningsBalance:0}});
    await db.purchaseOrder.create({data:{id,userId:owner,provider:'google-play',providerOrderId:googleOrderId,paymentMode:'live',
      currency:'USD',status:'COMPLETED',coins:1000,amount:10,confirmedAt:new Date('2025-11-30T23:00:00Z')}});
    await db.walletTransaction.create({data:{userId:owner,walletId:wallet.id,type:'PURCHASE',currency:'VANTA',
      amount:1000,balance:1000,status:'COMPLETED',reference:id}});
    await db.$executeRaw`INSERT INTO ${locking.table('play_coin_binding')}(order_id,payer_id,product_id,account_binding,google_order_digest,token_digest,coins,gross_cents)
      VALUES(${id},${owner},${productId},${accountBinding},${sha(googleOrderId)},${tokenDigest},1000,1000)`;
    const purchase:PlayPurchaseEvidence={googleOrderId,productId,tokenDigest,state:'PURCHASED',test:false,
      acknowledged:true,consumed:true,refundableQuantity:1};
    // Different periods per case keep each fixture's report namespace distinct.
    const month=String(sequence).padStart(2,'0'),period='2025'+month;
    const row=(type:string,amount:string,refundType='')=>[googleOrderId,'Nov 30','10:00',type,refundType,'com.vanta.app','One-time product',productId,'USD',amount,'USD',amount].join(',');
    const report=(rows:string[],periodOverride=period,generation='12345'):PlayReportArchive=>{
      const csv=Buffer.from([header,...rows].join('\n'));return {period:periodOverride,generation,archiveDigest:sha(csv),csv};
    };
    const reports=[report([row('Charge','10.00'),row('Google fee','-1.50')])];
    const observe=(archive:readonly PlayReportArchive[]=reports,read=async()=>purchase)=>observeGooglePlayCoinOrder(db,ledger.schema,id,read,async()=>archive);
    return {id,owner,binding,purchase,report,row,reports,observe,period};
  }
  test('replays concurrent matching observation once; later adjustment appends and no funds are released',async()=>{
    const f=await setup();
    const both=await Promise.all([f.observe(),f.observe()]);
    expect(both.map(x=>x.replayed).sort()).toEqual([false,true]);
    expect(both[0].evidence).toMatchObject({status:'REPORT_MATCHED_UNSETTLED',reportedNetUsdCents:850,cashEligibleCents:0});
    const late=f.report([f.row('Charge refund','-2.00','Partial')],'202502','12346');
    expect((await f.observe([...f.reports,late])).evidence).toMatchObject({status:'REVIEW_REQUIRED',refundCents:200,cashEligibleCents:0});
    const rows=await db.$queryRaw<{cash:bigint}[]>`SELECT cash_eligible_cents AS cash FROM ${locking.table('play_observation')} WHERE order_id=${f.id}`;
    expect(rows).toHaveLength(2);expect(rows.every(r=>r.cash===BigInt(0))).toBe(true);
    await expect(db.$executeRaw`DELETE FROM ${locking.table('play_observation')} WHERE order_id=${f.id}`).rejects.toThrow();
    expect(await db.wallet.findUniqueOrThrow({where:{userId:f.owner}})).toMatchObject({coinBalance:1000,earningsBalance:0});
    expect(await ledger.inspect(f.owner)).toMatchObject({coins:0,backing:0,recorded:0,held:0});
  },30000);
  test('rejects amended archive and CSV substitution, and does not replace previous evidence',async()=>{
    const f=await setup();
    // First test already recorded February; choose distinct contiguous period.
    const report=f.report([f.row('Charge','10.00'),f.row('Google fee','-1.50')],'202503');
    await f.observe([report]);
    await expect(f.observe([{...report,generation:'99999'}])).rejects.toThrow(/amendment review/);
    const replacement=f.report([f.row('Charge','10.00'),f.row('Google fee','-2.00')],'202503');
    await expect(f.observe([{...replacement,archiveDigest:report.archiveDigest}])).rejects.toThrow(/amendment review/);
    const rows=await db.$queryRaw<{count:bigint}[]>`SELECT count(*) AS count FROM ${locking.table('play_observation')} WHERE order_id=${f.id}`;
    expect(rows[0].count).toBe(BigInt(1));
  },30000);
  test('rejects provider state changes, changed local order, test/live mismatch and duplicate provider token',async()=>{
    const f=await setup();let n=0;
    await expect(f.observe(f.reports,async()=>({...f.purchase,state:++n===1?'PURCHASED':'CANCELLED'}))).rejects.toThrow(/changed during/);
    await expect(f.observe(f.reports,async()=>({...f.purchase,test:true}))).rejects.toThrow(/mode mismatch/);
    await expect(observeGooglePlayCoinOrder(db,ledger.schema,f.id,async()=>f.purchase,async()=>{
      await db.purchaseOrder.update({where:{id:f.id},data:{amount:11}});return f.reports;
    })).rejects.toThrow(/binding|changed during/);
    await db.purchaseOrder.update({where:{id:f.id},data:{amount:10}});
    await expect(db.$executeRaw`INSERT INTO ${locking.table('play_coin_binding')}(order_id,payer_id,product_id,account_binding,google_order_digest,token_digest,coins,gross_cents)
      VALUES('duplicate','other','coins_ci','account',${sha('different')},${f.binding.tokenDigest},1000,1000)`).rejects.toThrow();
    await db.walletTransaction.deleteMany({where:{reference:f.id}});
    await expect(f.observe()).rejects.toThrow(/ledger evidence/);
  },30000);
});
