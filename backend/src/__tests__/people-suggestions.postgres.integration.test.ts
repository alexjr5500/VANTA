import { randomUUID } from 'crypto';
import { Pool } from 'pg';
import { PrismaClient } from '@prisma/client';
import { getPeopleSuggestions } from '../services/people-suggestions.service';

let mockDb: PrismaClient;
jest.mock('../prisma', () => ({ get prisma() { return mockDb; } }));

const url = process.env.VANTA_PEOPLE_SUGGESTIONS_CI_DATABASE_URL;
const suite = url ? describe : describe.skip;

suite('People suggestions (disposable PostgreSQL)', () => {
  let admin: Pool, pool: Pool, schema: string;
  const viewer = 'viewer';
  const excluded = ['private', 'opted-out', 'search-hidden', 'profile-hidden', 'suspended', 'banned',
    'blocked', 'blocks-viewer', 'muted', 'no-follows', 'restricted', 'already-followed'];

  beforeAll(async () => {
    if (!url || !['localhost', '127.0.0.1'].includes(new URL(url).hostname) ||
      !new URL(url).pathname.endsWith('_test')) throw new Error('Disposable local PostgreSQL database required');
    schema = 'people_suggestions_' + randomUUID().replace(/-/g, '');
    admin = new Pool({ connectionString: url, max: 1 });
    await admin.query('CREATE SCHEMA "' + schema + '"');
    pool = new Pool({ connectionString: url, max: 2, options: '-c search_path=' + schema });
    const dbUrl = new URL(url);
    dbUrl.searchParams.set('schema', schema);
    mockDb = new PrismaClient({ datasources: { db: { url: dbUrl.toString() } } });
    await pool.query(`
      CREATE TABLE "User"(id text PRIMARY KEY,username text UNIQUE NOT NULL,"fullName" text,avatar text,verified boolean NOT NULL DEFAULT false,status text NOT NULL DEFAULT 'ACTIVE',"createdAt" timestamp NOT NULL DEFAULT now());
      CREATE TABLE "UserSettings"(id text PRIMARY KEY,"userId" text UNIQUE NOT NULL,"accountType" text NOT NULL DEFAULT 'PUBLIC',"privacyProfile" text NOT NULL DEFAULT 'public',"privacyFollows" text NOT NULL DEFAULT 'everyone',discoverability boolean NOT NULL DEFAULT true,"searchVisibility" boolean NOT NULL DEFAULT true,"profileSearchVisibility" boolean NOT NULL DEFAULT true);
      CREATE TABLE "Profile"(id text PRIMARY KEY,"userId" text UNIQUE NOT NULL,"avatarUrl" text);
      CREATE TABLE "VerificationBadge"(id text PRIMARY KEY,"userId" text UNIQUE NOT NULL,"badgeType" text,status text,"expiresAt" timestamp);
      CREATE TABLE "Follow"(id text PRIMARY KEY,"followerId" text NOT NULL,"followingId" text NOT NULL,"createdAt" timestamp NOT NULL DEFAULT now(),UNIQUE("followerId","followingId"));
      CREATE TABLE "BlockedUser"(id text PRIMARY KEY,"userId" text NOT NULL,"targetId" text NOT NULL);
      CREATE TABLE "MutedUser"(id text PRIMARY KEY,"userId" text NOT NULL,"targetId" text NOT NULL);
    `);
    for (const id of [viewer, 'source', 'related', 'also-related', 'can-follow-back', 'new-account', 'unfollowed-owner', ...excluded]) {
      await pool.query('INSERT INTO "User"(id,username,"fullName") VALUES ($1,$1,$1)', [id]);
    }
    await pool.query(`
      UPDATE "User" SET status='SUSPENDED' WHERE id='suspended';
      UPDATE "User" SET status='BANNED' WHERE id='banned';
      INSERT INTO "UserSettings"(id,"userId","accountType","privacyProfile") VALUES ('private','private','PRIVATE','private');
      INSERT INTO "UserSettings"(id,"userId",discoverability) VALUES ('opted-out','opted-out',false);
      INSERT INTO "UserSettings"(id,"userId","searchVisibility") VALUES ('search-hidden','search-hidden',false);
      INSERT INTO "UserSettings"(id,"userId","profileSearchVisibility") VALUES ('profile-hidden','profile-hidden',false);
      INSERT INTO "UserSettings"(id,"userId","privacyFollows") VALUES ('no-follows','no-follows','noone'),('restricted','restricted','followers'),('can-follow-back','can-follow-back','followers');
      INSERT INTO "BlockedUser" VALUES ('b1','viewer','blocked'),('b2','blocks-viewer','viewer');
      INSERT INTO "MutedUser" VALUES ('m1','viewer','muted');
      INSERT INTO "Profile" VALUES ('p1','related','https://example.test/related.png');
      INSERT INTO "VerificationBadge" VALUES ('v1','related','BLUE','ACTIVE',NULL);
    `);
    const edges = [
      [viewer, 'source'], [viewer, 'already-followed'], ['source', viewer],
      ['source', 'related'], ['source', 'also-related'], ['source', 'can-follow-back'],
      ['can-follow-back', viewer], ['unfollowed-owner', 'new-account'],
      ...excluded.map(id => ['source', id]),
    ];
    for (const [from, to] of edges) {
      await pool.query('INSERT INTO "Follow"(id,"followerId","followingId") VALUES ($1,$2,$3)', [from + ':' + to, from, to]);
    }
  });

  afterAll(async () => {
    if (mockDb) await mockDb.$disconnect();
    if (pool) await pool.end();
    if (admin) { if (schema) await admin.query('DROP SCHEMA IF EXISTS "' + schema + '" CASCADE'); await admin.end(); }
  });

  test('Home ranks real connections before discovery fallback and respects privacy, moderation and blocks', async () => {
    const people = await getPeopleSuggestions(viewer);
    expect(people.slice(0, 3).map(person => person.id).sort()).toEqual(['also-related', 'can-follow-back', 'related']);
    expect(people.map(person => person.id)).toContain('new-account');
    for (const id of [...excluded, viewer, 'source']) expect(people.map(person => person.id)).not.toContain(id);
    expect(new Set(people.map(person => person.id)).size).toBe(people.length);
    expect(people.find(person => person.id === 'related')).toMatchObject({ avatar: 'https://example.test/related.png', verified: true, verificationType: 'BLUE' });
  });

  test('Profile suggestions require an active follow of the visible source and contain only its eligible following', async () => {
    expect(await getPeopleSuggestions(viewer, 'unfollowed-owner')).toEqual([]);
    const ids = (await getPeopleSuggestions(viewer, 'source')).map(person => person.id).sort();
    expect(ids).toEqual(['also-related', 'can-follow-back', 'related']);

    await pool.query('INSERT INTO "Follow"(id,"followerId","followingId") VALUES (\'new-follow\',\'viewer\',\'related\')');
    expect((await getPeopleSuggestions(viewer, 'source')).map(person => person.id)).not.toContain('related');
    await pool.query('DELETE FROM "Follow" WHERE id=\'new-follow\'');

    await pool.query('DELETE FROM "Follow" WHERE "followerId"=\'viewer\' AND "followingId"=\'source\'');
    expect(await getPeopleSuggestions(viewer, 'source')).toEqual([]);
    await pool.query('INSERT INTO "Follow"(id,"followerId","followingId") VALUES (\'refollow\',\'viewer\',\'source\')');
    expect(await getPeopleSuggestions(viewer, 'source')).toHaveLength(3);
    await pool.query('INSERT INTO "UserSettings"(id,"userId",discoverability) VALUES (\'source\',\'source\',false)');
    expect(await getPeopleSuggestions(viewer, 'source')).toEqual([]);
  });
});
