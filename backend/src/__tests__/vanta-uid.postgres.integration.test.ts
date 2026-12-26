import { describe, expect, test, beforeAll, afterAll } from '@jest/globals';
import { Pool } from 'pg';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { PrismaClient } from '@prisma/client';

const url = process.env.VANTA_UID_TEST_DATABASE_URL;
const suite = url ? describe : describe.skip;
suite('VANTA UID production migration on disposable PostgreSQL', () => {
  const schema = 'vanta_uid_test_' + randomUUID().replace(/-/g, '');
  let admin: Pool, pool: Pool, client: PrismaClient;
  const fixture = ['existing-a', 'existing-b'];
  beforeAll(async () => {
    const target = new URL(url!);
    if (!['127.0.0.1','localhost'].includes(target.hostname) || !target.pathname.endsWith('_test')) {
      throw new Error('Only a disposable loopback database ending in _test is allowed');
    }
    admin = new Pool({ connectionString: target.toString(), max: 1 });
    await admin.query('CREATE SCHEMA "' + schema + '"');
    pool = new Pool({ connectionString: target.toString(), options: '-c search_path=' + schema + ',pg_catalog', max: 8 });
    await pool.query(`
      CREATE TABLE "User" (id text PRIMARY KEY, username text UNIQUE NOT NULL, coins int NOT NULL DEFAULT 0,status text NOT NULL DEFAULT 'ACTIVE');
      CREATE TABLE "Post" (id text PRIMARY KEY, "authorId" text NOT NULL REFERENCES "User"(id));
      INSERT INTO "User"(id,username,coins) VALUES ('existing-a','alice',42),('existing-b','bob',73);
      INSERT INTO "User"(id,username,status) VALUES ('deleted-legacy','deleted','DELETED');
      INSERT INTO "Post" VALUES ('post-a','existing-a');
    `);
    await pool.query(readFileSync(resolve(__dirname, '../../prisma/migrations/20261225003000_vanta_user_uid/migration.sql'), 'utf8'));
    target.searchParams.set('schema', schema);
    client = new PrismaClient({ datasources: { db: { url: target.toString() } } });
  });
  afterAll(async () => {
    await client?.$disconnect();
    await pool?.end();
    if (admin) {
      await admin.query('DROP SCHEMA IF EXISTS "' + schema + '" CASCADE');
      await admin.end();
    }
  });
  test('backfill preserves original IDs, balances and post relations', async () => {
    const rows = await pool.query('SELECT u.id,u.coins,x.uid FROM "User" u JOIN "UserUid" x ON x."userId"=u.id ORDER BY u.id');
    expect(rows.rows.map(r => [r.id,r.coins])).toEqual([['existing-a',42],['existing-b',73]]);
    expect(new Set(rows.rows.map(r => r.uid)).size).toBe(2);
    expect(rows.rows.every(r => /^[1-9]\d{11}$/.test(r.uid))).toBe(true);
    expect((await pool.query('SELECT "authorId" FROM "Post"')).rows[0].authorId).toBe('existing-a');
  });
  test('concurrent registrations, exact relation lookup, and collision retry', async () => {
    const existing = await client.userUid.findUniqueOrThrow({where:{userId:fixture[0]}});
    // Force the first candidate to collide, then use database randomness.
    const hex = (BigInt(existing.uid) - 100000000000n).toString(16).padStart(10,'0');
    const uuid = hex.slice(0,8) + '-' + hex.slice(8) + '00-4000-8000-000000000000';
    await pool.query(`CREATE SEQUENCE force_collision;
      CREATE FUNCTION gen_random_uuid() RETURNS uuid LANGUAGE plpgsql AS $$ BEGIN
        IF nextval('force_collision') = 1 THEN RETURN '${uuid}'::uuid; END IF;
        RETURN pg_catalog.gen_random_uuid(); END; $$;`);
    try {
      const fresh = new Pool({ connectionString: url!, options: '-c search_path=' + schema + ',pg_catalog', max: 1 });
      try { await fresh.query('INSERT INTO "User"(id,username) VALUES ($1,$1)', ['collision']); } finally { await fresh.end(); }
      const assigned = await client.userUid.findUniqueOrThrow({where:{userId:'collision'}});
      expect(assigned.uid).not.toBe(existing.uid);
      expect((await pool.query('SELECT last_value FROM force_collision')).rows[0].last_value).not.toBe('1');
    } finally {
      await pool.query('DROP FUNCTION gen_random_uuid(); DROP SEQUENCE force_collision;');
    }
    await Promise.all(Array.from({length:128},(_,i)=>pool.query('INSERT INTO "User"(id,username) VALUES ($1,$1)', ['new-'+i])));
    const count = await pool.query('SELECT count(*)::int as total, count(distinct uid)::int as distinct FROM "UserUid"');
    expect(count.rows[0]).toEqual({total:131,distinct:131});
    const match = await client.user.findMany({ where:{vantaUid:{is:{uid:existing.uid}}}, select:{id:true,vantaUid:{select:{uid:true}}} });
    expect(match).toEqual([{id:fixture[0],vantaUid:{uid:existing.uid}}]);
  });
  test('UID does not change after username edit or attempted direct update and is deleted with account', async () => {
    const old = await client.userUid.findUniqueOrThrow({where:{userId:fixture[1]}});
    await pool.query('UPDATE "User" SET username=$1 WHERE id=$2',['newname',fixture[1]]);
    expect(await client.userUid.findUniqueOrThrow({where:{userId:fixture[1]}})).toEqual(old);
    await expect(pool.query('UPDATE "UserUid" SET uid=$1 WHERE "userId"=$2',['123456789012',fixture[1]])).rejects.toThrow('immutable');
    await pool.query('UPDATE "User" SET status=$1 WHERE id=$2',['DEACTIVATED',fixture[1]]);
    expect(await client.userUid.findUniqueOrThrow({where:{userId:fixture[1]}})).toEqual(old);
    await pool.query('UPDATE "User" SET status=$1 WHERE id=$2',['DELETED',fixture[1]]);
    expect(await client.userUid.findUnique({where:{userId:fixture[1]}})).toBeNull();
    expect((await pool.query('SELECT status FROM "User" WHERE id=$1',[fixture[1]])).rows[0].status).toBe('DELETED');
    await pool.query('DELETE FROM "User" WHERE id=$1',['new-1']);
    expect(await client.userUid.findUnique({where:{userId:'new-1'}})).toBeNull();
  });
});
