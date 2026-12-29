import { canRelayVideo, requestVideoUpgrade, resolveVideoUpgrade, validCallDescription } from '../services/call-video-consent';
import { prisma } from '../prisma';

jest.mock('../prisma', () => ({ prisma: { callSession: { updateMany: jest.fn(), findFirst: jest.fn() } } }));

const alice = { callId: 'call', conversationId: 'direct', userId: 'alice', peerId: 'bob' };
const bob = { ...alice, userId: 'bob', peerId: 'alice' };
const outsider = { ...alice, userId: 'eve' };
let row: Record<string, any>;

// In-memory conditional-update fixture: exercise the actual predicates and
// mutations rather than returning a successful update for every request.
function matches(where: Record<string, any>, data: Record<string, any>): boolean {
  return Object.entries(where).every(([key, value]) => {
    if (key === 'OR') return value.some((part: any) => matches(part, data));
    if (key === 'AND') return value.every((part: any) => matches(part, data));
    if (value && typeof value === 'object') {
      if ('gt' in value) return data[key] instanceof Date && data[key] > value.gt;
      if ('lte' in value) return data[key] instanceof Date && data[key] <= value.lte;
    }
    return data[key] === value;
  });
}

beforeEach(() => {
  row = { id: 'session', callId: alice.callId, conversationId: alice.conversationId, callerId: 'alice', calleeId: 'bob',
    status: 'ANSWERED', type: 'VOICE', videoUpgradeRequestId: null, videoUpgradeRequesterId: null,
    videoUpgradeExpiresAt: null, videoUpgradeAcceptedAt: null };
  (prisma.callSession.updateMany as jest.Mock).mockImplementation(async ({ where, data }) => {
    if (!matches(where, row)) return { count: 0 };
    Object.assign(row, data);
    return { count: 1 };
  });
  (prisma.callSession.findFirst as jest.Mock).mockImplementation(async ({ where }) => matches(where, row) ? { id: row.id } : null);
});

describe('Mutual video upgrade consent', () => {
  test('voice call blocks video until the other participant explicitly accepts', async () => {
    expect(await canRelayVideo(alice)).toBe(false);
    const request = (await requestVideoUpgrade(alice))!;
    expect(row.type).toBe('VOICE');
    expect(await canRelayVideo(bob)).toBe(false);
    expect(await resolveVideoUpgrade(alice, request.requestId, 'accept')).toBe(false);
    expect(await resolveVideoUpgrade(bob, request.requestId, 'accept')).toBe(true);
    expect(await canRelayVideo(alice)).toBe(true);
    expect(await canRelayVideo(bob)).toBe(true);
    expect(await resolveVideoUpgrade(bob, request.requestId, 'accept')).toBe(false);
    expect(row.videoUpgradeAcceptedAt).toBeInstanceOf(Date);
  });
  test('decline and cancellation preserve voice; replay cannot approve a new request', async () => {
    const first = (await requestVideoUpgrade(bob))!;
    expect(await resolveVideoUpgrade(alice, first.requestId, 'decline')).toBe(true);
    expect(await canRelayVideo(bob)).toBe(false);
    const second = (await requestVideoUpgrade(alice))!;
    expect(second.requestId).not.toBe(first.requestId);
    expect(await resolveVideoUpgrade(bob, first.requestId, 'accept')).toBe(false);
    expect(await resolveVideoUpgrade(bob, second.requestId, 'cancel')).toBe(false);
    expect(await resolveVideoUpgrade(alice, second.requestId, 'cancel')).toBe(true);
    expect(await resolveVideoUpgrade(bob, second.requestId, 'accept')).toBe(false);
    expect(row.type).toBe('VOICE');
  });
  test('expired request cannot activate video', async () => {
    const request = (await requestVideoUpgrade(alice))!;
    row.videoUpgradeExpiresAt = new Date(Date.now() - 1);
    expect(await resolveVideoUpgrade(bob, request.requestId, 'accept')).toBe(false);
    expect(await canRelayVideo(alice)).toBe(false);
    expect(await requestVideoUpgrade(bob)).not.toBeNull();
  });
  test('only the exact call and participants can request or resolve', async () => {
    expect(await requestVideoUpgrade(outsider)).toBeNull();
    expect(await requestVideoUpgrade({ ...alice, conversationId: 'other' })).toBeNull();
    const request = (await requestVideoUpgrade(alice))!;
    expect(await resolveVideoUpgrade(outsider, request.requestId, 'accept')).toBe(false);
    expect(await resolveVideoUpgrade({ ...bob, callId: 'other' }, request.requestId, 'accept')).toBe(false);
    expect(await canRelayVideo(outsider)).toBe(false);
  });
  test('crossed requests and cancellation/acceptance races resolve only once', async () => {
    const [a, b] = await Promise.all([requestVideoUpgrade(alice), requestVideoUpgrade(bob)]);
    expect([a, b].filter(Boolean)).toHaveLength(1);
    const requester = a ? alice : bob;
    const recipient = a ? bob : alice;
    const id = (a || b)!.requestId;
    const results = await Promise.all([resolveVideoUpgrade(requester, id, 'cancel'), resolveVideoUpgrade(recipient, id, 'accept')]);
    expect(results.filter(Boolean)).toHaveLength(1);
  });
  test('ringing and ended calls cannot be upgraded; end invalidates active requests', async () => {
    row.status = 'RINGING';
    expect(await requestVideoUpgrade(alice)).toBeNull();
    row.status = 'ANSWERED';
    const request = (await requestVideoUpgrade(alice))!;
    row.status = 'ENDED';
    expect(await resolveVideoUpgrade(bob, request.requestId, 'accept')).toBe(false);
    expect(await canRelayVideo(alice)).toBe(false);
  });
  test('voice initial signaling refuses any video m-line, including port zero', () => {
    const audio = 'v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\n';
    expect(validCallDescription({ type: 'offer', sdp: audio }, 'offer', false)).toBe(true);
    expect(validCallDescription({ type: 'offer', sdp: audio + 'm=video 0 UDP/TLS/RTP/SAVPF 96\r\n' }, 'offer', false)).toBe(false);
    expect(validCallDescription({ type: 'answer', sdp: audio + 'm=video 9 UDP/TLS/RTP/SAVPF 96\n' }, 'answer', false)).toBe(false);
    expect(validCallDescription({ type: 'offer', sdp: audio + 'm=video 9 UDP/TLS/RTP/SAVPF 96\n' }, 'offer', true)).toBe(true);
    expect(validCallDescription({ type: 'answer', sdp: audio }, 'offer', false)).toBe(false);
  });
});
