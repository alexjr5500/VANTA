/**
 * VANTA-007 regression tests — analytics telemetry identity is server-authoritative.
 *
 * Public telemetry may remain anonymous, but client-supplied userId/sessionId
 * must never be persisted as an authenticated identity. Valid access tokens
 * bind telemetry to the current, active database session.
 */
import { beforeAll, afterAll, beforeEach, describe, expect, jest, test } from '@jest/globals';
import express from 'express';
import { createServer } from 'http';
import jwt from 'jsonwebtoken';

jest.mock('../prisma', () => ({
  prisma: {
    session: {
      findUnique: jest.fn(),
      update: jest.fn(),
      delete: jest.fn(),
    },
    user: {
      findUnique: jest.fn(),
    },
    consentRecord: { findFirst: jest.fn() },
    analyticsEvent: { createMany: jest.fn(), count: jest.fn(), groupBy: jest.fn() },
  },
}));

jest.mock('../security/auditLog', () => ({
  auditLog: { log: jest.fn().mockResolvedValue({}) },
}));

jest.mock('../services/analytics-events.service', () => ({
  analyticsEventsService: {
    track: jest.fn().mockResolvedValue(undefined),
    trackBatch: jest.fn().mockResolvedValue(undefined),
  },
}));

import { prisma } from '../prisma';
import { analyticsEventsService } from '../services/analytics-events.service';
import analyticsRoutes from '../routes/analytics.routes';
import { postHogPilot } from '../services/posthog-pilot';

const JWT_SECRET = 'analytics-identity-test-secret';

function signToken(userId: string, sessionId: string): string {
  return jwt.sign(
    { userId, role: 'USER', sessionId, type: 'access' },
    JWT_SECRET,
    { expiresIn: '15m' }
  );
}

describe('/api/analytics telemetry identity (VANTA-007)', () => {
  let server: any;
  let baseUrl: string;

  beforeAll(async () => {
    process.env.JWT_SECRET = JWT_SECRET;
    const app = express();
    app.use(express.json());
    app.use('/api/analytics', analyticsRoutes);
    server = createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address() as { port: number };
    baseUrl = `http://127.0.0.1:${address.port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve, reject) => server.close((error: Error | undefined) => error ? reject(error) : resolve()));
    delete process.env.JWT_SECRET;
  });

  beforeEach(() => {
    jest.clearAllMocks();
    (prisma.analyticsEvent.createMany as jest.Mock).mockResolvedValue({ count: 2 });
    (prisma.session.findUnique as jest.Mock).mockResolvedValue({
      id: 'session-authenticated',
      userId: 'real-user',
      token: 'stored-token',
      expiresAt: new Date(Date.now() + 60_000),
    });
    (prisma.session.update as jest.Mock).mockResolvedValue({});
    (prisma.consentRecord.findFirst as jest.Mock).mockResolvedValue({ granted: true });
    (prisma.user.findUnique as jest.Mock).mockResolvedValue({
      id: 'real-user',
      status: 'ACTIVE',
      dateOfBirth: new Date('1990-01-01T00:00:00Z'),
      role: 'USER',
    });
  });

  test('anonymous telemetry requires an explicit consent header and cannot claim identity', async () => {
    const response = await fetch(`${baseUrl}/api/analytics/track`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-vanta-analytics-consent': 'granted' },
      body: JSON.stringify({
        eventType: 'page_view',
        userId: 'victim-user',
        sessionId: 'victim-session',
      }),
    });

    expect(response.status).toBe(200);
    expect(analyticsEventsService.track).toHaveBeenCalledWith(expect.objectContaining({
      eventType: 'page_view',
      userId: undefined,
      sessionId: undefined,
    }));
  });

  test('authenticated single-event telemetry uses the verified session identity', async () => {
    const token = signToken('real-user', 'session-authenticated');
    const response = await fetch(`${baseUrl}/api/analytics/track`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        eventType: 'page_view',
        userId: 'victim-user',
        sessionId: 'victim-session',
      }),
    });

    expect(response.status).toBe(200);
    expect(analyticsEventsService.track).toHaveBeenCalledWith(expect.objectContaining({
      eventType: 'page_view',
      userId: 'real-user',
      sessionId: 'session-authenticated',
    }));
  });

  test('batch telemetry binds every event to the verified session identity', async () => {
    const token = signToken('real-user', 'session-authenticated');
    const response = await fetch(`${baseUrl}/api/analytics/track/batch`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        events: [
          { eventType: 'page_view', userId: 'victim-one', sessionId: 'session-one' },
          { eventType: 'like', userId: 'victim-two', sessionId: 'session-two' },
        ],
      }),
    });

    expect(response.status).toBe(200);
    expect(analyticsEventsService.trackBatch).toHaveBeenCalledWith([
      expect.objectContaining({ eventType: 'page_view', userId: 'real-user', sessionId: 'session-authenticated' }),
      expect.objectContaining({ eventType: 'like', userId: 'real-user', sessionId: 'session-authenticated' }),
    ]);
  });


  test('PostHog QA mirror requires explicit device and server consent and verified identity', async () => {
    const capture = jest.spyOn(postHogPilot, 'capture').mockResolvedValue('disabled');
    const token = signToken('real-user', 'session-authenticated');
    const send = (consent: string, auth = true) => fetch(baseUrl + '/api/analytics/track', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-vanta-analytics-consent': consent,
        'User-Agent': 'VANTAAndroid', ...(auth ? { Authorization: 'Bearer ' + token } : {}) },
      body: JSON.stringify({ eventType: 'page_view', path: '/discover', userId: 'spoofed' }),
    });
    try {
      expect((await send('denied')).status).toBe(200);
      expect((await send('granted', false)).status).toBe(200);
      expect(capture).not.toHaveBeenCalled();
      (prisma.consentRecord.findFirst as jest.Mock).mockResolvedValue({ granted: false });
      expect((await send('granted')).status).toBe(204);
      expect(capture).not.toHaveBeenCalled();
      (prisma.consentRecord.findFirst as jest.Mock).mockResolvedValue({ granted: true });
      expect((await send('granted')).status).toBe(200);
      expect(capture).toHaveBeenCalledTimes(1);
      expect(capture).toHaveBeenCalledWith(expect.objectContaining({ eventType: 'page_view' }),
        'real-user', 'android', expect.any(Function));
      const currentConsent = capture.mock.calls[0][3];
      expect(await currentConsent()).toBe(true);
      (prisma.consentRecord.findFirst as jest.Mock).mockResolvedValue({ granted: false });
      expect(await currentConsent()).toBe(false);
      (prisma.user.findUnique as jest.Mock).mockResolvedValue({ status: 'SCHEDULED_FOR_DELETION' });
      expect(await currentConsent()).toBe(false);
    } finally {
      capture.mockRestore();
    }
  });

  test('an invalid bearer token is rejected rather than downgraded to anonymous tracking', async () => {
    const response = await fetch(`${baseUrl}/api/analytics/track`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer invalid-token',
      },
      body: JSON.stringify({ eventType: 'page_view', userId: 'victim-user' }),
    });

    expect(response.status).toBe(401);
    expect(analyticsEventsService.track).not.toHaveBeenCalled();
  });
  const install = 'ad7233a4-8b54-4e62-b1de-8a451c1f859a';
  function launch(body: unknown, consent = 'granted', ua = 'VANTAAndroid') {
    return fetch(baseUrl + '/api/analytics/android/launch', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'x-vanta-analytics-consent': consent, 'User-Agent': ua },
      body: JSON.stringify(body),
    });
  }

  test('Android observation requires consent, validates fields and refuses ordinary browser', async () => {
    expect((await launch({ installation: install, versionCode: 3 }, 'denied')).status).toBe(204);
    expect((await launch({ installation: install, versionCode: 3 }, 'granted', 'Chrome')).status).toBe(400);
    expect((await launch({ installation: install, versionCode: -1 })).status).toBe(400);
    expect((await launch({ installation: install, versionCode: 3, userId: 'victim' })).status).toBe(400);
    expect(prisma.analyticsEvent.createMany).not.toHaveBeenCalled();
  });

  test('Android observation uses stable atomic deduplication keys and no raw ID or IP', async () => {
    expect((await launch({ installation: install, versionCode: 3 })).status).toBe(200);
    expect((await launch({ installation: install, versionCode: 3 })).status).toBe(200);
    expect((await launch({ installation: install, versionCode: 4 })).status).toBe(200);
    const calls = (prisma.analyticsEvent.createMany as jest.Mock).mock.calls as any[];
    expect(calls[0][0]).toEqual(calls[1][0]);
    expect(calls[0][0].skipDuplicates).toBe(true);
    expect(calls[0][0].data[0].id).toBe(calls[2][0].data[0].id);
    expect(calls[0][0].data[1].id).not.toBe(calls[2][0].data[1].id);
    expect(JSON.stringify(calls)).not.toContain(install);
    expect(calls[0][0].data[0].ipAddress).toBeUndefined();
  });

  test('Android summary requires admin and reserved events cannot use generic telemetry', async () => {
    expect((await fetch(baseUrl + '/api/analytics/android/summary')).status).toBe(401);
    const token = signToken('real-user', 'session-authenticated');
    expect((await fetch(baseUrl + '/api/analytics/android/summary', { headers: { Authorization: 'Bearer ' + token } })).status).toBe(403);
    const response = await fetch(baseUrl + '/api/analytics/track', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'x-vanta-analytics-consent': 'granted' },
      body: JSON.stringify({ eventType: 'android.release.first_seen' }),
    });
    expect(response.status).toBe(400);
    expect(prisma.analyticsEvent.count).not.toHaveBeenCalled();
  });

});
