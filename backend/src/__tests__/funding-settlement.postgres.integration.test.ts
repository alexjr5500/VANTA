import { PrismaClient } from '@prisma/client';
import { randomUUID, randomBytes } from 'node:crypto';
import { FundingLedgerPrototype } from './helpers/funding-ledger.prototype';
import { stageVerifiedCoinSettlement } from './helpers/funding-settlement-intake.prototype';
import { FundingLedgerLocking } from '../services/funding-ledger-locking';
import type { ReconciledSettlementReport } from '../services/funding-settlement.model';
import { fundingLedgerSchemaStatements } from '../services/funding-ledger-schema.candidate';

test('candidate PL/pgSQL function definitions use balanced named delimiters and END semicolons',()=>{
  const ddl=fundingLedgerSchemaStatements('funding_ci_'+'a'.repeat(32));
  const functions=ddl.filter(s=>s.startsWith('CREATE FUNCTION'));
  expect(functions.length).toBe(7);
  for(const statement of functions) {
    expect(statement.split('$funding$')).toHaveLength(3);
    expect(statement.trim().endsWith('END; $funding$')).toBe(true);
  }
});

const url=process.env.VANTA_CI_FINANCE_DATABASE_URL;
const suite=url?describe:describe.skip;
suite('verified settlement evidence intake (disposable PostgreSQL)',()=>{
  let ledger:FundingLedgerPrototype, db:PrismaClient, locking:FundingLedgerLocking;
  const users:string[]=[], invoices:string[]=[];
  const key=()=>randomUUID(), hash=(bytes=32)=>'0x'+randomBytes(bytes).toString('hex');
  beforeAll(async()=>{
    ledger=new FundingLedgerPrototype(url!);
    db=new PrismaClient({datasources:{db:{url:url!}}});
    locking=new FundingLedgerLocking(ledger.schema);
    await ledger.open();
  },30000);
  afterAll(async()=>{
    try {
      if(db) {
        await db.shopCryptoCase.deleteMany({where:{invoiceId:{in:invoices}}});
        await db.shopTreasuryTransfer.deleteMany({where:{invoiceId:{in:invoices}}});
        await db.shopCryptoInvoice.deleteMany({where:{id:{in:invoices}}});
        await db.user.deleteMany({where:{id:{in:users}}});
      }
    } finally {try {if(ledger) await ledger.close();} finally {if(db) await db.$disconnect();}}
  },30000);
  async function user(coins:number) {
    const id='settlement-ci-'+key();users.push(id);
    await db.user.create({data:{id,username:id,dateOfBirth:new Date('1990-01-01')}});
    await db.wallet.create({data:{userId:id,coinBalance:coins}});
    return id;
  }
  async function fixture(gift=false,treasuryHashOverride?:string) {
    const payer=await user(gift?0:1000),recipient=gift?await user(1000):payer;
    const paymentHash=hash(),treasuryHash=treasuryHashOverride||hash(),source=hash(20),destination=hash(20);
    const now=Date.now()-120000,network='usdc-base',amountAtomic='10000000';
    const order=await db.purchaseOrder.create({data:{userId:payer,recipientUserId:gift?recipient:null,coins:1000,amount:10,
      currency:'USD',provider:'crypto',paymentMethod:network,paymentMode:'live',status:'COMPLETED',
      providerOrderId:'live:'+paymentHash,providerReference:paymentHash,confirmedAt:new Date(now+1000)}});
    const invoice=await db.shopCryptoInvoice.create({data:{orderId:order.id,payerId:payer,product:'coins',network,
      address:source,amountAtomic,transactionHash:paymentHash,verifiedAt:new Date(now),settledAt:new Date(now+2000),
      expiresAt:new Date(now+60000),startBlock:1,scanCursor:2}});
    invoices.push(invoice.id);
    const treasury=await db.shopTreasuryTransfer.create({data:{invoiceId:invoice.id,network,source,destination,amountAtomic,
      status:'VERIFIED',authorizedBy:'synthetic-admin',transactionHash:treasuryHash,verifiedAt:new Date(now+3000)}});
    const report:ReconciledSettlementReport={orderId:order.id,invoiceId:invoice.id,treasuryId:treasury.id,network,
      paymentHash,treasuryHash,treasuryDestination:destination,amountAtomic,reportRef:'report:'+key(),
      reportDigest:randomBytes(32).toString('hex'),status:'SETTLED',currency:'USD',grossCents:1000,deductionsCents:125,
      netCents:875,reportedAt:new Date(now+4000)};
    return {report,payer,recipient};
  }
  const stage=(report:ReconciledSettlementReport)=>db.$transaction(tx=>stageVerifiedCoinSettlement(tx,ledger.schema,report),{timeout:20000});
  const evidence= (orderId:string)=>db.$queryRaw<{status:string;net:bigint}[]>`SELECT status,net_cents AS net FROM ${locking.table('purchase_settlement')} WHERE order_id=${orderId}`;
  test('concurrent verified gift settlement intakes once without issuing new coins or backing',async()=>{
    const {report,payer,recipient}=await fixture(true);
    const results=await Promise.all([stage(report),stage(report)]);
    expect(results.filter(r=>!r.replayed)).toHaveLength(1);
    expect(results[0]).toMatchObject({payerId:payer,recipientId:recipient,netCents:875,status:'RECONCILIATION_REQUIRED'});
    expect(await evidence(report.orderId)).toEqual([{status:'RECONCILIATION_REQUIRED',net:BigInt(875)}]);
    expect(await ledger.inspect(recipient)).toEqual({coins:0,backing:0,recorded:0,held:0});
    expect(await db.wallet.findUniqueOrThrow({where:{userId:recipient}})).toMatchObject({coinBalance:1000,earningsBalance:0});
    expect(await db.wallet.findUniqueOrThrow({where:{userId:payer}})).toMatchObject({coinBalance:0});
    await expect(stage({...report,deductionsCents:126,netCents:874})).rejects.toThrow('conflicts');
  },30000);
  test('simulation and unverified custody cannot qualify',async()=>{
    const {report}=await fixture();
    await db.purchaseOrder.update({where:{id:report.orderId},data:{paymentMode:'test'}});
    await expect(stage(report)).rejects.toThrow('completed live');
    await db.purchaseOrder.update({where:{id:report.orderId},data:{paymentMode:'live'}});
    await db.shopTreasuryTransfer.update({where:{id:report.treasuryId},data:{status:'SUBMITTED_UNVERIFIED',verifiedAt:null}});
    await expect(stage(report)).rejects.toThrow('treasury transfer required');
    expect(await evidence(report.orderId)).toHaveLength(0);
  },30000);
  test('net money or source mismatch fails closed',async()=>{
    const {report}=await fixture();
    await expect(stage({...report,netCents:1000})).rejects.toThrow('net USD settlement');
    await expect(stage({...report,treasuryDestination:hash(20)})).rejects.toThrow('net USD settlement');
    await expect(stage({...report,reportedAt:new Date(0)})).rejects.toThrow('net USD settlement');
    expect(await evidence(report.orderId)).toHaveLength(0);
  },30000);
  test('refund review and refunded order cannot become eligible',async()=>{
    const {report}=await fixture();
    await db.shopCryptoCase.create({data:{invoiceId:report.invoiceId,kind:'REFUND',status:'OPEN',reason:'Synthetic refund review'}});
    await expect(stage(report)).rejects.toThrow('refund or reconciliation review');
    await db.shopCryptoCase.update({where:{invoiceId:report.invoiceId},data:{status:'REJECTED'}});
    await db.purchaseOrder.update({where:{id:report.orderId},data:{status:'REFUNDED',refundedAt:new Date()}});
    await expect(stage(report)).rejects.toThrow('completed live');
    expect(await evidence(report.orderId)).toHaveLength(0);
  },30000);
  test('duplicate report reference and cross-role chain hash are fenced',async()=>{
    const a=await fixture();await stage(a.report);
    const b=await fixture();
    await expect(stage({...b.report,reportRef:a.report.reportRef})).rejects.toThrow();
    expect(await evidence(b.report.orderId)).toHaveLength(0);
    // A distinct purchase's outgoing hash must not equal a prior incoming hash.
    const cross=await fixture(false,a.report.paymentHash);
    await expect(stage(cross.report)).rejects.toThrow();
    expect(await evidence(cross.report.orderId)).toHaveLength(0);
  },30000);
  test('evidence is immutable and transaction failure rolls back intake and reference claims',async()=>{
    const {report}=await fixture();
    await expect(db.$transaction(async tx=>{
      await stageVerifiedCoinSettlement(tx,ledger.schema,report);throw new Error('synthetic rollback');
    })).rejects.toThrow('synthetic rollback');
    expect(await evidence(report.orderId)).toHaveLength(0);
    await stage(report);
    await expect(db.$executeRaw`UPDATE ${locking.table('purchase_settlement')} SET net_cents=1 WHERE order_id=${report.orderId}`).rejects.toThrow();
    await expect(db.$executeRaw`DELETE FROM ${locking.table('purchase_settlement_claim')} WHERE order_id=${report.orderId}`).rejects.toThrow();
    expect(await evidence(report.orderId)).toEqual([{status:'RECONCILIATION_REQUIRED',net:BigInt(875)}]);
  },30000);
});
