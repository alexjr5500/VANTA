/** Tests the exact additive candidate DDL and lock protocol; never runs
 * against a production database. The prototype constructor enforces the
 * existing disposable finance CI guard before any direct test connection. */
import { Prisma, PrismaClient } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import { fundingSchemaName } from '../services/funding-ledger-schema.candidate';
import { FundingLedgerPrototype } from './helpers/funding-ledger.prototype';
import { FundingLedgerLocking } from '../services/funding-ledger-locking';
import type { FundingKind } from '../services/funding-allocation.model';

const url=process.env.VANTA_CI_FINANCE_DATABASE_URL;
const suite=url ? describe : describe.skip;
const id=(prefix='id')=>prefix+':'+randomUUID();
function deferred() {
  let resolve!: ()=>void;
  const promise=new Promise<void>(r=>{resolve=r;});
  return {promise,resolve};
}
async function beforeDeadline<T>(work: Promise<T>, ms=5000): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([work,new Promise<never>((_,reject)=>{
      timer=setTimeout(()=>reject(new Error('Unrelated funding operation blocked')),ms);
    })]);
  } finally {if(timer) clearTimeout(timer);}
}
suite('scoped funding locks and durable schema candidate (disposable PostgreSQL)',()=>{
  let ledger: FundingLedgerPrototype, db: PrismaClient, locking: FundingLedgerLocking;
  beforeAll(async()=>{
    ledger=new FundingLedgerPrototype(url!);
    db=new PrismaClient({datasources:{db:{url:url!}}});
    locking=new FundingLedgerLocking(ledger.schema);
    await ledger.open();
  },30000);
  afterAll(async()=>{
    try {if(ledger) await ledger.close();} finally {if(db) await db.$disconnect();}
  },30000);

  async function seed(kind: FundingKind='SETTLED_PURCHASE',owner=id('owner'),coins=105,backing=kind==='SETTLED_PURCHASE'?coins:0) {
    const rootId=id('root'),lotId=id('lot');
    await ledger.seed({id:rootId,kind,disputed:false},{id:lotId,rootId,ownerId:owner,coins,backingCents:backing},
      kind==='SETTLED_PURCHASE'?id('settlement'):null);
    return {rootId,lotId,owner};
  }
  const transfer=(source:{owner:string;lotId:string},receiver=id('receiver'),event=id('event'))=>
    ledger.transfer(event,source.owner,receiver,100,[{lotId:source.lotId,receiverCoins:100,feeCoins:5,recipientLotId:id('child')}]);

  test('a held owner lock does not serialize an unrelated funded transfer',async()=>{
    const first=await seed(),independent=await seed();
    const acquired=deferred(),release=deferred();
    const holder=db.$transaction(async tx=>{
      await locking.lockKeys(tx,'OWNER',[first.owner]);
      acquired.resolve();
      await release.promise;
    },{timeout:20000});
    await beforeDeadline(Promise.race([acquired.promise,holder.then(()=>{throw new Error('Funding lock holder ended early');})]));
    let completed=false;
    const blocked=transfer(first).finally(()=>{completed=true;});
    // Observe it immediately: even an unexpected error must not leak a rejection.
    const observed=blocked.then(value=>({value,error:null}),error=>({value:null,error}));
    try {
      await expect(beforeDeadline(transfer(independent))).resolves.toMatchObject({receivedCoins:100});
      expect(completed).toBe(false);
    } finally {
      release.resolve();
      await holder;
      const result=await observed;
      expect(result.error).toBeNull();
    }
    expect(await ledger.inspect(first.owner)).toMatchObject({coins:0,backing:0});
  },30000);

  test('ancestor lock fences a different owner descendant; unrelated root still progresses',async()=>{
    const source=await seed(),recipient=id('recipient'),giftId=id('gift');
    await ledger.gift(giftId,source.owner,recipient,100,[{lotId:source.lotId,coins:100}]);
    const independent=await seed(),acquired=deferred(),release=deferred();
    const holder=db.$transaction(async tx=>{
      await locking.lockRoots(tx,[source.rootId]);
      // A dispute becomes visible once the blocked descendant takes its root
      // locks and re-reads the effective root flags in READ COMMITTED.
      await tx.$executeRaw`UPDATE ${locking.table('root')} SET disputed=true WHERE id=${source.rootId}`;
      acquired.resolve();
      await release.promise;
    },{timeout:20000});
    await beforeDeadline(Promise.race([acquired.promise,holder.then(()=>{throw new Error('Funding lock holder ended early');})]));
    let completed=false;
    const spend=ledger.gift(id('gift'),recipient,id('receiver'),10,[{lotId:'gift-lot:'+giftId,coins:10}])
      .then(value=>({value,error:null}),error=>({value:null,error})).finally(()=>{completed=true;});
    try {
      await expect(beforeDeadline(transfer(independent))).resolves.toMatchObject({receivedCoins:100});
      expect(completed).toBe(false);
    } finally {release.resolve(); await holder;}
    const result=await spend;
    expect(String(result.error)).toMatch(/disputed/);
    expect(await ledger.inspect(recipient)).toMatchObject({coins:70,recorded:66,held:66});
  },30000);

  test('opposite-direction transfers take owner locks in one order',async()=>{
    const a=await seed(),b=await seed();
    const results=await Promise.all([transfer(a,b.owner),transfer(b,a.owner)]);
    expect(results.every(r=>r.receivedCoins===100)).toBe(true);
    expect(await ledger.inspect(a.owner)).toMatchObject({coins:100,backing:100});
    expect(await ledger.inspect(b.owner)).toMatchObject({coins:100,backing:100});
  },30000);

  test('same event key with disjoint owners and conflicting intent commits only once',async()=>{
    const a=await seed(),b=await seed(),event=id('same-event');
    const before=await ledger.counts();
    const outcomes=await Promise.allSettled([transfer(a,id('recipient'),event),transfer(b,id('recipient'),event)]);
    expect(outcomes.filter(r=>r.status==='fulfilled')).toHaveLength(1);
    const rejected=outcomes.find(r=>r.status==='rejected') as PromiseRejectedResult;
    expect(String(rejected.reason)).toMatch(/conflicts/);
    expect(await ledger.counts()).toMatchObject({events:before.events+1,movements:before.movements+1});
    expect((await ledger.inspect(a.owner)).coins+(await ledger.inspect(b.owner)).coins).toBe(105);
  },30000);

  test('schema prevents finalized event, movement, earning, lot and ancestry tampering',async()=>{
    const source=await seed(),creator=id('creator'),gift=id('gift');
    await ledger.gift(gift,source.owner,creator,100,[{lotId:source.lotId,coins:100}]);
    const unrelated=await seed();
    await expect(db.$executeRaw`UPDATE ${locking.table('event')} SET result='{}' WHERE id=${gift}`).rejects.toThrow(/immutable/);
    await expect(db.$executeRaw`DELETE FROM ${locking.table('movement')} WHERE event_id=${gift}`).rejects.toThrow(/cannot be deleted/);
    await expect(db.$executeRaw`UPDATE ${locking.table('earning')} SET cents=999 WHERE event_id=${gift}`).rejects.toThrow(/immutable/);
    await expect(db.$executeRaw`UPDATE ${locking.table('lot')} SET coins=999 WHERE id=${source.lotId}`).rejects.toThrow(/cannot be reassigned or increased/);
    await expect(db.$executeRaw`INSERT INTO ${locking.table('root_parent')}(child,parent)
      VALUES (${'gift-root:'+gift},${unrelated.rootId})`).rejects.toThrow(/sealed funding ancestry/);
    await expect(db.$executeRaw`INSERT INTO ${locking.table('earning_root')}(event_id,root_id) VALUES (${gift},${unrelated.rootId})`)
      .rejects.toThrow(/finalized/);
    expect(await ledger.inspect(creator)).toMatchObject({coins:70,recorded:66});
  },30000);

  test('nonpurchase backing and reversal of a dispute flag fail at database boundary',async()=>{
    const promo=await seed('PROMOTIONAL');
    await expect(db.$executeRaw`INSERT INTO ${locking.table('lot')}(id,root_id,owner_id,coins,backing_cents)
      VALUES (${id('fake')},${promo.rootId},${promo.owner},100,100)`).rejects.toThrow(/Nonpurchase funding/);
    await ledger.dispute(id('event'),promo.rootId);
    await expect(db.$executeRaw`UPDATE ${locking.table('root')} SET disputed=false WHERE id=${promo.rootId}`).rejects.toThrow(/immutable/);
    expect(await ledger.inspect(promo.owner)).toMatchObject({coins:105,backing:0});
  },30000);

  test('gross reservation can neither overallocate a single earning nor commit incomplete',async()=>{
    const source=await seed(),creator=id('creator'),gift=id('gift');
    await ledger.gift(gift,source.owner,creator,100,[{lotId:source.lotId,coins:100}]);
    const reservation=id('reservation');
    await expect(db.$transaction(async tx=>{
      await tx.$executeRaw`INSERT INTO ${locking.table('withdrawal_reservation')}(id,owner_id,gross_cents,status)
        VALUES (${reservation},${creator},67,'RESERVED')`;
      await tx.$executeRaw`INSERT INTO ${locking.table('withdrawal_allocation')}(withdrawal_id,earning_id,cents)
        VALUES (${reservation},${gift},67)`;
    })).rejects.toThrow(/exceeds reservation or earning/);
    expect(await ledger.withdrawalReservation(reservation)).toBeNull();
    await expect(db.$transaction(async tx=>{
      await tx.$executeRaw`INSERT INTO ${locking.table('withdrawal_reservation')}(id,owner_id,gross_cents,status)
        VALUES (${reservation},${creator},66,'RESERVED')`;
      await tx.$executeRaw`INSERT INTO ${locking.table('withdrawal_allocation')}(withdrawal_id,earning_id,cents)
        VALUES (${reservation},${gift},65)`;
      await locking.assertComplete(tx);
    })).rejects.toThrow(/Incomplete gross funding reservation/);
    expect(await ledger.withdrawalReservation(reservation)).toBeNull();
    // Use a native pg client to prove the server rejects incomplete COMMIT
    // independently of the Prisma driver's commit-error propagation.
    const native=new Client({connectionString:url!});
    await native.connect();
    try {
      const schema=fundingSchemaName(ledger.schema);
      await native.query('BEGIN');
      await native.query('INSERT INTO '+schema+'."withdrawal_reservation"(id,owner_id,gross_cents,status) VALUES ($1,$2,66,$3)',[reservation,creator,'RESERVED']);
      await native.query('INSERT INTO '+schema+'."withdrawal_allocation"(withdrawal_id,earning_id,cents) VALUES ($1,$2,65)',[reservation,gift]);
      await expect(native.query('COMMIT')).rejects.toThrow(/Incomplete gross funding reservation/);
      expect(await ledger.withdrawalReservation(reservation)).toBeNull();
    } finally {await native.end();}
    await db.$transaction(tx=>ledger.reserveWithdrawalWithinWalletTransaction(tx,{withdrawalId:reservation,ownerId:creator,grossCents:66,balanceBeforeCents:66}));
    expect(await ledger.withdrawalReservation(reservation)).toEqual({status:'RESERVED',gross:66,allocated:66});
  },30000);

  test('unfinalized event fails before Prisma callback returns and isolation must be read committed',async()=>{
    const event=id('event');
    await expect(db.$transaction(async tx=>{
      await tx.$executeRaw`INSERT INTO ${locking.table('event')}(id,fingerprint) VALUES (${event},'synthetic')`;
      await locking.assertComplete(tx);
    })).rejects.toThrow(/Unfinalized funding event/);
    const found=await db.$queryRaw<{id:string}[]>`SELECT id FROM ${locking.table('event')} WHERE id=${event}`;
    expect(found).toHaveLength(0);
    const native=new Client({connectionString:url!});
    await native.connect();
    try {
      const schema=fundingSchemaName(ledger.schema);
      await native.query('BEGIN');
      await native.query('INSERT INTO '+schema+'."event"(id,fingerprint) VALUES ($1,$2)',[event,'native-synthetic']);
      await expect(native.query('COMMIT')).rejects.toThrow(/Unfinalized funding event/);
      expect((await native.query('SELECT id FROM '+schema+'."event" WHERE id=$1',[event])).rowCount).toBe(0);
    } finally {await native.end();}
    await expect(db.$transaction(tx=>locking.lockKeys(tx,'OWNER',[id('owner')]),
      {isolationLevel:Prisma.TransactionIsolationLevel.RepeatableRead})).rejects.toThrow(/READ COMMITTED/);
  },30000);
});
