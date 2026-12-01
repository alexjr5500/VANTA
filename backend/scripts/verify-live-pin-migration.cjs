// Disposable loopback CI service only; test the actual checked-in migration.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { Client } = require('pg');
const url = new URL(process.env.DATABASE_URL || '');
assert.equal(url.hostname, '127.0.0.1');
assert.equal(url.pathname, '/vanta_queue_test');
const migration = fs.readFileSync(path.join(__dirname, '../prisma/migrations/20261130180000_live_pinned_message/migration.sql'), 'utf8');
async function main() {
  const a = new Client({ connectionString: url.toString() });
  const b = new Client({ connectionString: url.toString() });
  const schema = 'live_pin_' + randomUUID().replaceAll('-', '');
  await a.connect();
  let peerConnected = false;
  try {
    await a.query('CREATE SCHEMA "' + schema + '"');
    await a.query('SET search_path TO "' + schema + '"');
    await a.query('CREATE TABLE "LiveStream" (id text PRIMARY KEY, title text NOT NULL, "viewerCount" integer NOT NULL DEFAULT 0)');
    await a.query('INSERT INTO "LiveStream" VALUES ($1,$2,$3),($4,$5,$6)', ['existing','Historical live',17,'other','Other live',2]);
    await a.query(migration);
    const old = (await a.query('SELECT * FROM "LiveStream" WHERE id=$1',['existing'])).rows[0];
    assert.deepEqual(old,{id:'existing',title:'Historical live',viewerCount:17,pinnedMessageId:null});
    await b.connect(); peerConnected = true;
    await b.query('SET search_path TO "' + schema + '"');
    await a.query('UPDATE "LiveStream" SET "pinnedMessageId"=$1 WHERE id=$2',['message1','existing']);
    assert.equal((await b.query('SELECT "pinnedMessageId" FROM "LiveStream" WHERE id=$1',['existing'])).rows[0].pinnedMessageId,'message1');
    assert.equal((await b.query('SELECT "pinnedMessageId" FROM "LiveStream" WHERE id=$1',['other'])).rows[0].pinnedMessageId,null);
    await b.query('UPDATE "LiveStream" SET "pinnedMessageId"=NULL WHERE id=$1',['existing']);
    assert.equal((await a.query('SELECT "pinnedMessageId" FROM "LiveStream" WHERE id=$1',['existing'])).rows[0].pinnedMessageId,null);
    console.log('Live pin migration: historical data retained, isolated stream state and cross-connection persistence PASS');
  } finally {
    if (peerConnected) await b.end();
    await a.query('DROP SCHEMA IF EXISTS "' + schema + '" CASCADE');
    await a.end();
  }
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
