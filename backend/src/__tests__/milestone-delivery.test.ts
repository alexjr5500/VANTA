import { NotificationService } from '../services/notification.service';
import { prisma } from '../prisma';
import { pushNotificationService } from '../services/push/push-notification.service';
import type { MilestoneEvent } from '../services/milestone-calendar';

jest.mock('../prisma', () => ({
  prisma: {
    user: { findUnique: jest.fn() },
    notificationPreferences: { findUnique: jest.fn() },
    notification: { create: jest.fn(), findFirst: jest.fn(), count: jest.fn() },
    milestoneDelivery: { create: jest.fn() },
    $transaction: jest.fn(),
  },
}));
jest.mock('../services/push/push-notification.service', () => ({
  pushNotificationService: { dispatchForCreatedNotification: jest.fn().mockResolvedValue([]) },
}));
const service = new NotificationService();
const event: MilestoneEvent = { kind: 'birthday', phase: 'birthday', year: 2026, referenceKey: 'birthday:2026' };

beforeEach(() => {
  jest.clearAllMocks();
  (prisma.user.findUnique as jest.Mock).mockResolvedValue({ status: 'ACTIVE', dateOfBirth: new Date('1990-11-30T00:00:00Z') });
  (prisma.notificationPreferences.findUnique as jest.Mock).mockResolvedValue({ pushAlerts: false, birthdayAlerts: true });
  (prisma.$transaction as jest.Mock).mockImplementation(async callback => callback(prisma));
  (prisma.milestoneDelivery.create as jest.Mock).mockResolvedValue({});
  (prisma.notification.create as jest.Mock).mockResolvedValue({ id: 'private-card', userId: 'owner', type: 'milestone', title: 'Happy Birthday!', message: 'Birthday wishes', data: null });
  (prisma.notification.count as jest.Mock).mockResolvedValue(1);
  (prisma.notification.findFirst as jest.Mock).mockResolvedValue(null);
});

describe('private celebration delivery', () => {
  test('creates the in-app card independently of device push preference and claims the durable key', async () => {
    await service.notifyCelebration('owner', event);
    expect(prisma.milestoneDelivery.create).toHaveBeenCalledWith({ data: { userId: 'owner', referenceKey: 'birthday:2026' } });
    expect(prisma.notification.create).toHaveBeenCalledWith({ data: expect.objectContaining({ userId: 'owner', type: 'milestone', actorId: undefined, referenceKey: 'birthday:2026' }) });
    expect(pushNotificationService.dispatchForCreatedNotification).toHaveBeenCalledTimes(1);
  });

  test('does not recreate a deleted card or dispatch a duplicate push when the durable key exists', async () => {
    (prisma.milestoneDelivery.create as jest.Mock).mockRejectedValueOnce({ code: 'P2002' });
    expect(await service.notifyCelebration('owner', { ...event, phase: 'belated' })).toBeNull();
    expect(prisma.notification.create).not.toHaveBeenCalled();
    expect(pushNotificationService.dispatchForCreatedNotification).not.toHaveBeenCalled();
  });

  test('honors birthday opt-out independently of push settings', async () => {
    (prisma.notificationPreferences.findUnique as jest.Mock).mockResolvedValueOnce({ pushAlerts: true, birthdayAlerts: false });
    expect(await service.notifyCelebration('owner', event)).toBeNull();
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  test.each([{ status: 'ACTIVE', dateOfBirth: null }, { status: 'ACTIVE', dateOfBirth: new Date('2020-01-01T00:00:00Z') }, { status: 'SUSPENDED', dateOfBirth: new Date('1990-01-01T00:00:00Z') }])('rejects ineligible or restricted recipients before writing: %j', async owner => {
    (prisma.user.findUnique as jest.Mock).mockResolvedValueOnce(owner);
    expect(await service.notifyCelebration('owner', event)).toBeNull();
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
});
