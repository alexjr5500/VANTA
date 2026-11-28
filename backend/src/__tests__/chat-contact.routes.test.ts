import express from 'express';
import { createServer, Server } from 'http';
import { prisma } from '../prisma';
import { assertDirectMessageAllowed } from '../services/chat.service';
import { notificationService } from '../services/notification.service';
import { chatContactRoutes } from '../routes/chat-contact.routes';

jest.mock('../prisma', () => ({ prisma: {
  user: { findFirst: jest.fn() },
  chatContactRequest: { findMany: jest.fn(), findFirst: jest.fn(), upsert: jest.fn(), updateMany: jest.fn() },
} }));
jest.mock('../services/chat.service', () => ({ assertDirectMessageAllowed: jest.fn() }));
jest.mock('../services/notification.service', () => ({ notificationService: { createNotification: jest.fn() } }));
jest.mock('../services/chat-contact.service', () => ({ getChatUploadUsage: jest.fn() }));

describe('contact request lifecycle HTTP handlers', () => {
  let server: Server;
  let base: string;
  const requests = prisma.chatContactRequest;
  const actor = (user: string) => ({ 'Content-Type': 'application/json', 'x-test-actor': user });
  const put = (path: string, user: string, body: object = {}) => fetch(base + path, { method: 'PUT', headers: actor(user), body: JSON.stringify(body) });
  beforeAll(async () => {
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      const id = req.get('x-test-actor');
      if (id) Object.assign(req, { user: { userId: id } });
      next();
    });
    app.use(chatContactRoutes);
    server = createServer(app);
    await new Promise<void>(resolve => { server.listen(0, '127.0.0.1', resolve); });
    base = 'http://127.0.0.1:' + (server.address() as { port: number }).port;
  });
  afterAll(async () => { await new Promise<void>(resolve => { server.close(() => resolve()); }); });
  beforeEach(() => {
    jest.resetAllMocks();
    (assertDirectMessageAllowed as jest.Mock).mockResolvedValue(undefined);
    (notificationService.createNotification as jest.Mock).mockResolvedValue(undefined);
  });

  test('unauthenticated cancellation cannot update a request', async () => {
    expect((await put('/requests/r1/cancel', '')).status).toBe(401);
    expect(requests.updateMany).not.toHaveBeenCalled();
  });
  test('sender cancels only a pending request with an atomic owner and state predicate', async () => {
    (requests.updateMany as jest.Mock).mockResolvedValue({ count: 1 });
    const result = await put('/requests/r1/cancel', 'sender');
    expect(result.status).toBe(200);
    expect(await result.json()).toEqual({ status: 'CANCELLED' });
    expect(requests.updateMany).toHaveBeenCalledWith({ where: { id: 'r1', senderId: 'sender', status: 'PENDING' }, data: { status: 'CANCELLED' } });
    expect(notificationService.createNotification).not.toHaveBeenCalled();
  });
  test('recipient, third party and already-reviewed requests cannot be cancelled', async () => {
    (requests.updateMany as jest.Mock).mockResolvedValue({ count: 0 });
    for (const user of ['recipient', 'outsider', 'sender']) {
      expect((await put('/requests/r1/cancel', user)).status).toBe(404);
      expect(requests.updateMany).toHaveBeenLastCalledWith(expect.objectContaining({ where: { id: 'r1', senderId: user, status: 'PENDING' } }));
    }
  });
  test('recipient acceptance rechecks privacy and cannot overwrite cancellation', async () => {
    (requests.findFirst as jest.Mock).mockResolvedValue({ senderId: 'sender' });
    (assertDirectMessageAllowed as jest.Mock).mockRejectedValueOnce(new Error('blocked'));
    expect((await put('/requests/r1', 'recipient', { status: 'ACCEPTED' })).status).toBe(403);
    expect(requests.updateMany).not.toHaveBeenCalled();
    (requests.updateMany as jest.Mock).mockResolvedValueOnce({ count: 0 });
    expect((await put('/requests/r1', 'recipient', { status: 'ACCEPTED' })).status).toBe(409);
    expect(requests.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'r1', recipientId: 'recipient', status: 'PENDING' } }));
    expect(notificationService.createNotification).not.toHaveBeenCalled();
  });
  test('recipient decline remains scoped to pending request and does not notify', async () => {
    (requests.findFirst as jest.Mock).mockResolvedValue({ senderId: 'sender' });
    (requests.updateMany as jest.Mock).mockResolvedValue({ count: 1 });
    expect((await put('/requests/r1', 'recipient', { status: 'DECLINED' })).status).toBe(200);
    expect(requests.updateMany).toHaveBeenCalledWith({ where: { id: 'r1', recipientId: 'recipient', status: 'PENDING' }, data: { status: 'DECLINED' } });
    expect(notificationService.createNotification).not.toHaveBeenCalled();
  });
  test('cancelled request retry does not create a new notification or reopen approval', async () => {
    (prisma.user.findFirst as jest.Mock).mockResolvedValue({ id: 'recipient', username: 'target' });
    (requests.upsert as jest.Mock).mockResolvedValue({ id: 'r1', status: 'CANCELLED' });
    const res = await fetch(base + '/requests', { method: 'POST', headers: actor('sender'), body: JSON.stringify({ username: '@target' }) });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ status: 'CANCELLED' });
    expect(requests.upsert).toHaveBeenCalledWith(expect.objectContaining({ update: {} }));
    expect(notificationService.createNotification).not.toHaveBeenCalled();
  });
  test('refresh reads only own incoming pending and outgoing history', async () => {
    (requests.findMany as jest.Mock).mockResolvedValue([]);
    const res = await fetch(base + '/requests', { headers: actor('sender') });
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    expect(requests.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { recipientId: 'sender', status: 'PENDING' } }));
    expect(requests.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { senderId: 'sender' } }));
  });
});
