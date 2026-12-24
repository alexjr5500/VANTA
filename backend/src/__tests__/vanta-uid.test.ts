import { beforeEach, describe, expect, jest, test } from '@jest/globals';
import { parseAdminUidSearch } from '../services/admin-user-search';
jest.mock('../prisma', () => ({ prisma: { userUid: { findUnique: jest.fn() }, user: { findMany: jest.fn(), count: jest.fn() } } }));
jest.mock('../services', () => ({}));
jest.mock('../security', () => ({}));
jest.mock('../services/verification.service', () => ({}));
jest.mock('../services/appeal.service', () => ({}));
jest.mock('../services/follower-reward.service', () => ({}));
jest.mock('../services/notification.service', () => ({}));
import { prisma } from '../prisma';
import { getMyVantaUid } from '../controllers/uid.controller';
import { getUserManagement } from '../controllers/admin.controller';

function response() {
  const res: any = { headers: {}, statusCode: 200, body: undefined,
    set(key: string, value: string) { this.headers[key] = value; return this; },
    status(code: number) { this.statusCode = code; return this; },
    json(body: unknown) { this.body = body; return this; },
  };
  return res;
}
const lookup = prisma.userUid.findUnique as any;
beforeEach(() => jest.clearAllMocks());

describe('VANTA UID', () => {
  test('accepts only complete numeric or displayed group format for exact admin lookup', () => {
    expect(parseAdminUidSearch('583921648072')).toBe('583921648072');
    expect(parseAdminUidSearch(' 5839 2164 8072 ')).toBe('583921648072');
    for (const invalid of ['5839', '5839216480720', '083921648072', '@583921648072', '5839-2164-8072', '5839a21648072', ['583921648072']]) {
      expect(parseAdminUidSearch(invalid)).toBeNull();
    }
  });
  test('does not retrieve UID without authentication', async () => {
    const res = response();
    await getMyVantaUid({} as any, res);
    expect(res.statusCode).toBe(401);
    expect(lookup).not.toHaveBeenCalled();
  });
  test('reads only the authenticated account, not supplied IDs, and is no-store', async () => {
    lookup.mockResolvedValue({ uid: '583921648072' });
    const res = response();
    await getMyVantaUid({ user: { userId: 'owner' }, query: { userId: 'other' }, params: { userId: 'other' } } as any, res);
    expect(lookup).toHaveBeenCalledWith({ where: { userId: 'owner' }, select: { uid: true } });
    expect(res.body).toEqual({ uid: '583921648072' });
    expect(res.headers['Cache-Control']).toBe('private, no-store');
  });
  test('does not invent a UID when migration has not run', async () => {
    lookup.mockResolvedValue(null);
    const res = response();
    await getMyVantaUid({ user: { userId: 'owner' } } as any, res);
    expect(res.statusCode).toBe(503);
    expect(res.body.uid).toBeUndefined();
  });
});

describe('UID in authorized admin management', () => {
  const list = prisma.user.findMany as any;
  const count = prisma.user.count as any;
  test('matches exact UID and preserves status/role filters; does not run partial search', async () => {
    list.mockResolvedValue([{ id:'owner', username:'amara', createdAt:new Date('2026-01-01'), verified:false, vantaUid:{uid:'583921648072'} }]);
    count.mockResolvedValue(1);
    const res = response();
    await getUserManagement({ query: {search:'5839 2164 8072', status:'ACTIVE', role:'USER'} } as any, res);
    const where = { AND: [{status:'ACTIVE'}, {role:'USER'}, {vantaUid:{is:{uid:'583921648072'}}}] };
    expect(count).toHaveBeenCalledWith({where});
    expect(list).toHaveBeenCalledTimes(1);
    expect(list.mock.calls[0][0].where).toEqual(where);
    expect(res.body.users[0]).toMatchObject({id:'owner', uid:'583921648072'});
    expect(res.body.users[0].vantaUid).toBeUndefined();
    expect(res.headers['Cache-Control']).toBe('private, no-store');
  });
  test('unmatched UID does not fall back to partial username or email', async () => {
    list.mockResolvedValue([]); count.mockResolvedValue(0);
    const res = response();
    await getUserManagement({ query:{search:'583921648072'} } as any, res);
    expect(res.body.total).toBe(0);
    expect(list).toHaveBeenCalledTimes(1);
    expect(count).toHaveBeenCalledTimes(1);
  });
});
