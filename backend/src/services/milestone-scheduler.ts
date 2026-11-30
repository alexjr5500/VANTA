import { Prisma } from '@prisma/client';
import { prisma } from '../prisma';
import { notificationService } from './notification.service';
import { candidateMonthDays, planMilestones } from './milestone-calendar';

type Candidate = { id: string; dateOfBirth: Date | null; createdAt: Date; zone: string; birthdayAlerts: boolean; anniversaryAlerts: boolean };
export async function sweepUserMilestones(now = new Date()): Promise<void> {
  const keys = Prisma.join(candidateMonthDays(now));
  let cursor = '', attempted = 0, failures = 0;
  for (;;) {
    const rows = await prisma.$queryRaw<Candidate[]>`
      SELECT u."id", u."dateOfBirth", u."createdAt",
        COALESCE(p."milestoneTimeZone", 'UTC') AS zone,
        COALESCE(p."birthdayAlerts", true) AS "birthdayAlerts",
        COALESCE(p."anniversaryAlerts", true) AS "anniversaryAlerts"
      FROM "User" u LEFT JOIN "NotificationPreferences" p ON p."userId" = u."id"
      WHERE u."status" = 'ACTIVE' AND u."dateOfBirth" IS NOT NULL AND u."id" > ${cursor}
        AND ((COALESCE(p."birthdayAlerts", true) AND (EXTRACT(MONTH FROM u."dateOfBirth") * 100 + EXTRACT(DAY FROM u."dateOfBirth")) IN (${keys}))
        OR (COALESCE(p."anniversaryAlerts", true) AND (EXTRACT(MONTH FROM u."createdAt") * 100 + EXTRACT(DAY FROM u."createdAt")) IN (${keys})))
      ORDER BY u."id" LIMIT 250
    `;
    if (!rows.length) break;
    for (let start = 0; start < rows.length; start += 10) {
      const work = rows.slice(start, start + 10).flatMap(user => planMilestones(user, now).map(event => ({ user, event })));
      attempted += work.length;
      const results = await Promise.allSettled(work.map(({ user, event }) => notificationService.notifyCelebration(user.id, event)));
      failures += results.filter(result => result.status === 'rejected').length;
    }
    cursor = rows[rows.length - 1].id;
    if (rows.length < 250) break;
  }
  console.info('[Milestones] sweep completed', { attempted, failures });
}
