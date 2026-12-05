/** Destructive integration tests: only a fresh loopback CI database and scratch files. */
import fs from 'fs';
import os from 'os';
import path from 'path';
import { randomUUID } from 'crypto';

const suite = process.env.VANTA_RUN_PRIVACY_INTEGRATION === '1' ? describe : describe.skip;
suite('Privacy enforcement with actual PostgreSQL and local storage', () => {
  jest.setTimeout(60000);
  let db: typeof import('../prisma').prisma;
  let sweep: typeof import('../services/privacy-media-erasure.service').sweepDeletedAccountImages;
  let retention: typeof import('../services/privacy-retention.service').sweepPrivacyRetention;
  let root: string;
  const now = new Date('2026-12-02T12:00:00Z');
  const past = new Date('2023-01-01T00:00:00Z');
  const future = new Date('2027-01-01T00:00:00Z');
  const original = { ...process.env };
  beforeAll(async () => {
    if (process.env.CI !== 'true' || process.env.DATABASE_URL !== 'postgresql://test:test@127.0.0.1:5432/vanta_privacy_test?schema=public' ||
      ['CLOUDINARY_CLOUD_NAME','CLOUDINARY_API_KEY','CLOUDINARY_API_SECRET','CLOUDINARY_URL'].some(key => !!process.env[key])) {
      throw new Error('Refusing privacy integration against non-disposable infrastructure');
    }
    root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'vanta-privacy-ci-')));
    fs.mkdirSync(path.join(root, 'optimized'));
    process.env.UPLOAD_STORAGE_DIR = root;
    process.env.VANTA_PRIVACY_MEDIA_SHARED_STORAGE = 'true';
    process.env.DATA_RETENTION_DAYS = '730';
    delete process.env.VANTA_PRIVACY_EXPORT_SHARED_STORAGE;
    db = (await import('../prisma')).prisma;
    sweep = (await import('../services/privacy-media-erasure.service')).sweepDeletedAccountImages;
    retention = (await import('../services/privacy-retention.service')).sweepPrivacyRetention;
    if (await db.user.count() !== 0 || await db.uploadedFile.count() !== 0 || await db.analyticsEvent.count() !== 0) throw new Error('Expected empty disposable schema');
  });
  afterAll(async () => {
    if (db) await db.$disconnect();
    if (root) fs.rmSync(root, { recursive: true, force: true });
    for (const key of ['UPLOAD_STORAGE_DIR','VANTA_PRIVACY_MEDIA_SHARED_STORAGE','DATA_RETENTION_DAYS','VANTA_PRIVACY_EXPORT_SHARED_STORAGE']) {
      if (original[key] === undefined) delete process.env[key]; else process.env[key] = original[key];
    }
  });
  async function user(deleted: boolean) {
    const id = randomUUID();
    await db.user.create({ data: { id, username: 'privacy_' + id, status: deleted ? 'DELETED' : 'ACTIVE' } });
    if (deleted) await db.accountDeactivation.create({ data: { userId: id, deactivationType: 'SCHEDULED', status: 'DELETED', permanentlyDeletedAt: past } });
    return id;
  }
  async function image(userId: string, category = 'avatar') {
    const id = randomUUID();
    const filename = id + '.png';
    const filePath = path.join(root, filename);
    const derivative = path.join(root, 'optimized', id + '.webp');
    fs.writeFileSync(filePath, 'synthetic image bytes');
    fs.writeFileSync(derivative, 'synthetic derivative bytes');
    const url = 'https://example.invalid/' + filename;
    await db.uploadedFile.create({ data: { id, userId, filename, originalName: filename, url, path: filePath, fileType: 'IMAGE', mimeType: 'image/png', size: 21, category } });
    return { id, filePath, derivative, url };
  }
  test('removes originals and derivatives only for unshared unheld erased accounts', async () => {
    const eligible = await image(await user(true));
    const active = await image(await user(false));
    const shared = await image(await user(true));
    await db.photo.create({ data: { userId: await user(false), url: shared.url } });
    const heldUser = await user(true);
    const held = await image(heldUser);
    await db.report.create({ data: { reporterId: await user(false), targetId: heldUser, type: 'USER', reason: 'synthetic evidence hold' } });
    const privateMedia = await image(await user(true), 'message');
    const result = await sweep(now);
    expect(result).toEqual({ erased: 1, failed: 0 });
    expect(fs.existsSync(eligible.filePath)).toBe(false);
    expect(fs.existsSync(eligible.derivative)).toBe(false);
    expect((await db.uploadedFile.findUniqueOrThrow({ where: { id: eligible.id } })).deletedAt).toEqual(now);
    for (const file of [active, shared, held, privateMedia]) {
      expect(fs.existsSync(file.filePath)).toBe(true);
      expect(fs.existsSync(file.derivative)).toBe(true);
      expect((await db.uploadedFile.findUniqueOrThrow({ where: { id: file.id } })).deletedAt).toBeNull();
    }
  });
  test('invalid storage references cannot erase unrelated files and remain retryable', async () => {
    const file = await image(await user(true));
    const outside = path.join(root, 'unrelated.txt');
    fs.writeFileSync(outside, 'retain');
    await db.uploadedFile.update({ where: { id: file.id }, data: { path: outside } });
    expect(await sweep(now)).toEqual({ erased: 0, failed: 1 });
    expect(fs.existsSync(outside)).toBe(true);
    expect(fs.existsSync(file.filePath)).toBe(true);
    expect((await db.uploadedFile.findUniqueOrThrow({ where: { id: file.id } })).deletedAt).toBeNull();
    await db.uploadedFile.update({ where: { id: file.id }, data: { path: file.filePath } });
    expect(await sweep(now)).toEqual({ erased: 1, failed: 0 });
    expect(fs.existsSync(outside)).toBe(true);
    expect(fs.existsSync(file.filePath)).toBe(false);
  });
  test('account erasure preserves held evidence and rotates held candidates instead of starving other requests', async () => {
    const { complianceService } = await import('../services/compliance.service');
    const held: Array<{ userId: string; postId: string }> = [];
    async function schedule(offset: number) {
      const userId = await user(false);
      await db.user.update({ where: { id: userId }, data: { status: 'SCHEDULED_FOR_DELETION', bio: 'synthetic private data' } });
      await db.accountDeactivation.create({ data: {
        userId, deactivationType: 'SCHEDULED', status: 'SCHEDULED_FOR_DELETION',
        scheduledFor: past, recoveryPeriodEnd: past, updatedAt: new Date(past.getTime() + offset),
      } });
      await db.accountDeletionRequest.create({ data: { userId, scheduledFor: past } });
      const post = await db.post.create({ data: { authorId: userId, content: 'synthetic evidence' } });
      return { userId, postId: post.id };
    }
    for (let i = 0; i < 10; i++) {
      const fixture = await schedule(i);
      if (i === 0) await image(fixture.userId, 'verification'); // orphan proof is held without a verification request
      else await db.moderationQueue.create({ data: { targetType: 'POST', targetId: fixture.postId, status: 'PENDING' } });
      held.push(fixture);
    }
    const eligible = await schedule(100);
    await db.session.create({ data: { userId: eligible.userId, token: randomUUID(), expiresAt: future } });
    expect(await complianceService.permanentlyDeleteExpiredAccounts()).toMatchObject({ deleted: 0, failed: 10 });
    const second = await complianceService.permanentlyDeleteExpiredAccounts();
    expect(second).toMatchObject({ deleted: 1, failed: 9 });
    for (const fixture of held) {
      expect((await db.accountDeactivation.findUniqueOrThrow({ where: { userId: fixture.userId } })).status).toBe('SCHEDULED_FOR_DELETION');
      expect((await db.accountDeletionRequest.findUniqueOrThrow({ where: { userId: fixture.userId } })).status).toBe('PENDING');
      expect(await db.post.findUnique({ where: { id: fixture.postId } })).not.toBeNull();
    }
    expect(await db.post.findUnique({ where: { id: eligible.postId } })).toBeNull();
    expect(await db.session.count({ where: { userId: eligible.userId } })).toBe(0);
    expect(await db.user.findUnique({ where: { id: eligible.userId } })).toMatchObject({ status: 'DELETED', bio: null });
    expect((await db.accountDeletionRequest.findUniqueOrThrow({ where: { userId: eligible.userId } })).status).toBe('PROCESSED');
  });
  test('expired export archives are physically removed without touching current or unrelated files', async () => {
    const { complianceService } = await import('../services/compliance.service');
    const archiveRoot = fs.mkdtempSync(path.join(root, 'exports-'));
    const previousDir = process.env.VANTA_PRIVACY_EXPORT_STORAGE_DIR;
    const previousShared = process.env.VANTA_PRIVACY_EXPORT_SHARED_STORAGE;
    process.env.VANTA_PRIVACY_EXPORT_STORAGE_DIR = archiveRoot;
    process.env.VANTA_PRIVACY_EXPORT_SHARED_STORAGE = 'true';
    try {
      const owner = await user(false);
      const expiredPath = path.join(archiveRoot, 'vanta-export-' + randomUUID() + '.zip');
      const currentPath = path.join(archiveRoot, 'vanta-export-' + randomUUID() + '.zip');
      const missingPath = path.join(archiveRoot, 'vanta-export-' + randomUUID() + '.zip');
      const unrelated = path.join(root, 'unrelated-retention.txt');
      fs.writeFileSync(expiredPath, 'synthetic expired archive');
      fs.writeFileSync(currentPath, 'synthetic current archive');
      fs.writeFileSync(unrelated, 'retain');
      const expired = await db.dataExportRequest.create({ data: { userId: owner, filePath: expiredPath, status: 'COMPLETED', expiresAt: past } });
      const current = await db.dataExportRequest.create({ data: { userId: owner, filePath: currentPath, status: 'COMPLETED', expiresAt: future } });
      const missing = await db.dataExportRequest.create({ data: { userId: owner, filePath: missingPath, status: 'COMPLETED', expiresAt: past } });
      const invalid = await db.dataExportRequest.create({ data: { userId: owner, filePath: unrelated, status: 'COMPLETED', expiresAt: past, updatedAt: past } });
      const alias = await db.dataExportRequest.create({ data: { userId: owner, filePath: currentPath, status: 'COMPLETED', expiresAt: past, updatedAt: past } });
      expect(await retention(now)).toMatchObject({ exports: 2, failed: 2, exportsEnabled: true });
      expect(await db.dataExportRequest.findUnique({ where: { id: alias.id } })).toMatchObject({ filePath: currentPath, updatedAt: now });
      expect(fs.existsSync(expiredPath)).toBe(false);
      expect(fs.existsSync(currentPath)).toBe(true);
      expect(fs.existsSync(unrelated)).toBe(true);
      for (const id of [expired.id, missing.id]) {
        expect(await db.dataExportRequest.findUnique({ where: { id } })).toMatchObject({ status: 'EXPIRED', filePath: null });
      }
      expect(await db.dataExportRequest.findUnique({ where: { id: invalid.id } })).toMatchObject({ filePath: unrelated, updatedAt: now });
      expect(await db.dataExportRequest.findUnique({ where: { id: current.id } })).toMatchObject({ status: 'COMPLETED', filePath: currentPath });
      await expect(complianceService.downloadExport(expired.id, owner)).rejects.toThrow();
      await expect(complianceService.downloadExport(current.id, await user(false))).rejects.toThrow();
      const noExpiry = await db.dataExportRequest.create({ data: { userId: owner, filePath: currentPath, status: 'COMPLETED' } });
      await expect(complianceService.downloadExport(noExpiry.id, owner)).rejects.toThrow('expired');
    } finally {
      if (previousDir === undefined) delete process.env.VANTA_PRIVACY_EXPORT_STORAGE_DIR; else process.env.VANTA_PRIVACY_EXPORT_STORAGE_DIR = previousDir;
      if (previousShared === undefined) delete process.env.VANTA_PRIVACY_EXPORT_SHARED_STORAGE; else process.env.VANTA_PRIVACY_EXPORT_SHARED_STORAGE = previousShared;
    }
  });
  test('identity and video retention inventory distinguishes completed erasure accounts without deleting documents or media', async () => {
    const { reviewRestrictedRetention } = await import('../services/privacy-retention-review.service');
    const baseline = await reviewRestrictedRetention(now);
    const owner = await user(false);
    const erasedOwner = await user(true);
    const document = await image(owner, 'verification');
    await db.propertyVerification.create({ data: { userId: owner, type: 'LANDLORD', status: 'EXPIRED', expiresAt: past, proofDocumentIds: JSON.stringify([document.id]) } });
    const video = async (userId: string, hls: boolean) => {
      const file = await image(userId, 'reel');
      await db.uploadedFile.update({ where: { id: file.id }, data: { fileType: 'VIDEO', mimeType: 'video/mp4', hlsUrl: hls ? 'https://example.invalid/fixture.m3u8' : null } });
      return file;
    };
    const active = await video(owner, false);
    const erased = await video(erasedOwner, true);
    const review = await reviewRestrictedRetention(now);
    expect(review.identity).toMatchObject({ verificationFiles: baseline.identity.verificationFiles + 1, expiredPropertyVerifications: baseline.identity.expiredPropertyVerifications + 1, deletionAuthorized: false });
    expect(review.video).toMatchObject({ videos: baseline.video.videos + 2, deletedAccountVideos: baseline.video.deletedAccountVideos + 1, deletedAccountDerivativeVideos: baseline.video.deletedAccountDerivativeVideos + 1, deletionAuthorized: false });
    for (const file of [document, active, erased]) {
      expect(fs.existsSync(file.filePath)).toBe(true);
      expect((await db.uploadedFile.findUniqueOrThrow({ where: { id: file.id } })).deletedAt).toBeNull();
    }
  });
  test('verification proof cannot be reused after erasure or quarantine and explicit expiry is visible', async () => {
    const homes = await import('../services/homes.service');
    const owner = await user(false);
    const erased = await image(owner, 'verification');
    const quarantined = await image(owner, 'verification');
    await db.uploadedFile.update({ where: { id: erased.id }, data: { deletedAt: past } });
    await db.uploadedFile.update({ where: { id: quarantined.id }, data: { moderationOriginalPath: quarantined.filePath } });
    for (const proof of [erased, quarantined]) {
      await expect(homes.submitVerification(owner, { type: 'LANDLORD', proofDocumentIds: [proof.id] })).rejects.toThrow('Invalid proof document');
    }
    await db.propertyVerification.create({ data: { userId: owner, type: 'LANDLORD', status: 'VERIFIED', expiresAt: past } });
    expect(await homes.getMyVerification(owner)).toMatchObject({ status: 'EXPIRED' });
    expect(await db.propertyVerification.findFirst({ where: { userId: owner } })).toMatchObject({ status: 'VERIFIED' });
  });
  test('restored privacy verifier refuses stale accounts, media and consent until their state matches replay evidence', async () => {
    const { verifyRestoredPrivacyState } = await import('../services/privacy-restore-verification.service');
    const owner = await user(false);
    const file = await image(owner, 'avatar');
    const expected = { accounts: [{ userId: owner, erasedAt: past }], media: [{ fileId: file.id, ownerId: owner, erasedAt: past }], consent: [{ userId: owner, type: 'analytics', state: 'denied' as const, changedAt: past }] };
    await db.consentRecord.create({ data: { userId: owner, type: 'analytics', granted: true, createdAt: past } });
    const before = await db.$transaction(tx => verifyRestoredPrivacyState(tx, expected));
    expect(before).toMatchObject({ accountsFailed: 1, mediaFailed: 1, consentFailed: 1, matchesBatch: false, publicationAuthorized: false });
    // Synthetic restored-state fixture, not a production replay operation.
    await db.user.update({ where: { id: owner }, data: { status: 'DELETED', email: 'deleted-' + owner + '@vanta.app', username: 'deleted_' + owner } });
    await db.accountDeactivation.create({ data: { userId: owner, deactivationType: 'SCHEDULED', status: 'DELETED', permanentlyDeletedAt: past } });
    await db.uploadedFile.update({ where: { id: file.id }, data: { deletedAt: past } });
    await db.consentRecord.create({ data: { userId: owner, type: 'analytics', granted: false, createdAt: now } });
    const after = await db.$transaction(tx => verifyRestoredPrivacyState(tx, expected));
    expect(after).toMatchObject({ accountsFailed: 0, mediaFailed: 0, consentFailed: 0, matchesBatch: true, publicationAuthorized: false });
    expect(fs.existsSync(file.filePath)).toBe(true); // DB tombstone is not physical provider erasure.
  });
  test('authenticated complete consent replay suppresses historical grants and is idempotent', async () => {
    const { generateKeyPairSync, sign, createHash } = await import('crypto');
    const { rehearsePrivacyConsentReplay } = await import('../services/privacy-consent-replay.service');
    const owner = await user(false);
    const { privateKey, publicKey } = generateKeyPairSync('ed25519');
    const publicKeyPem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
    const initial = { source: 'synthetic', snapshot: 'restore_fixture', sequence: 0, digest: 'a'.repeat(64) };
    await db.consentRecord.createMany({ data: ['analytics','marketing'].map(type => ({ userId: owner, type, granted: true, createdAt: past })) });
    const make = (entries: any[]) => {
      const bytes = Buffer.from(JSON.stringify({ version: 1, source: initial.source, snapshot: initial.snapshot, from: 1, through: entries.length, previous: initial.digest, entries }));
      return { batches: [{ bytes, signature: sign(null, bytes, privateKey) }], publicKeyPem, initial, final: { ...initial, sequence: entries.length, digest: createHash('sha256').update(bytes).digest('hex') } };
    };
    const base = { kind: 'consent_changed', userId: owner, at: now.toISOString() };
    const payload = make([{ ...base, sequence: 1, consentType: 'analytics', state: 'denied' }, { ...base, sequence: 2, consentType: 'marketing', state: 'granted' }]);
    await expect(rehearsePrivacyConsentReplay({ ...payload, final: { ...payload.final, sequence: 3 } })).rejects.toThrow('Incomplete');
    expect(await db.consentRecord.count({ where: { userId: owner } })).toBe(2);
    await expect(rehearsePrivacyConsentReplay(payload)).resolves.toMatchObject({ applied: 2, unchanged: 0, publicationAuthorized: false });
    await expect(rehearsePrivacyConsentReplay(payload)).resolves.toMatchObject({ applied: 0, unchanged: 2, publicationAuthorized: false });
    const records = await db.consentRecord.findMany({ where: { userId: owner, createdAt: now }, orderBy: { type: 'asc' } });
    expect(records.map(r => [r.type, r.granted])).toEqual([['analytics', false], ['marketing:NOT_SET', false]]);
    const mixed = make([{ sequence: 1, kind: 'account_erased', userId: owner, at: now.toISOString() }]);
    await expect(rehearsePrivacyConsentReplay(mixed)).rejects.toThrow('separate reconciliation');
  });
  test('AI audience cache expires after the configured lifetime while held and saved AI records remain', async () => {
    const { purgeExpiredAudienceCache } = await import('../services/privacy-retention.service');
    const owner = await user(false);
    const held = await user(false);
    await db.report.create({ data: { reporterId: owner, targetId: held, type: 'USER', reason: 'synthetic AI evidence' } });
    const unheld = await user(false);
    const fixture = (userId: string, reportType: string, generatedAt: Date) => db.aIAnalytics.create({
      data: { userId, reportType, generatedAt, periodStart: past, periodEnd: past, insights: '{}' },
    });
    const stale = await fixture(unheld, 'AUDIENCE', past);
    const current = await fixture(unheld, 'AUDIENCE', now);
    const retained = await fixture(held, 'AUDIENCE', past);
    const other = await fixture(unheld, 'FINANCIAL', past);
    const saved = await db.aIContent.create({ data: { userId: unheld, contentType: 'caption', generatedContent: 'synthetic saved content', approved: true, createdAt: past } });
    expect(await purgeExpiredAudienceCache(now)).toBe(1);
    expect(await db.aIAnalytics.findUnique({ where: { id: stale.id } })).toBeNull();
    for (const id of [current.id, retained.id, other.id]) expect(await db.aIAnalytics.findUnique({ where: { id } })).not.toBeNull();
    expect(await db.aIContent.findUnique({ where: { id: saved.id } })).not.toBeNull();
  });
  test('retention removes expired optional events and credentials but preserves current and financial evidence', async () => {
    const userId = await user(false);
    const old = await db.analyticsEvent.create({ data: { userId, eventType: 'page_view', createdAt: past } });
    const fresh = await db.analyticsEvent.create({ data: { userId, eventType: 'page_view', createdAt: now } });
    const financial = await db.analyticsEvent.create({ data: { userId, eventType: 'GIFT_SENT', createdAt: past } });
    const expiredReset = await db.passwordResetToken.create({ data: { userId, tokenHash: randomUUID(), expiresAt: past } });
    const currentReset = await db.passwordResetToken.create({ data: { userId, tokenHash: randomUUID(), expiresAt: future } });
    const expiredLogin = await db.twoFactorLoginChallenge.create({ data: { userId, tokenHash: randomUUID(), expiresAt: past } });
    const currentLogin = await db.twoFactorLoginChallenge.create({ data: { userId, tokenHash: randomUUID(), expiresAt: future } });
    const consent = await db.consentRecord.create({ data: { userId, type: 'analytics', granted: false, createdAt: past } });
    expect(await retention(now)).toMatchObject({ analytics: 1, passwordResets: 1, loginChallenges: 1, failed: 0 });
    expect(await db.analyticsEvent.findUnique({ where: { id: old.id } })).toBeNull();
    expect(await db.analyticsEvent.findUnique({ where: { id: fresh.id } })).not.toBeNull();
    expect(await db.analyticsEvent.findUnique({ where: { id: financial.id } })).not.toBeNull();
    expect(await db.passwordResetToken.findUnique({ where: { id: expiredReset.id } })).toBeNull();
    expect(await db.passwordResetToken.findUnique({ where: { id: currentReset.id } })).not.toBeNull();
    expect(await db.twoFactorLoginChallenge.findUnique({ where: { id: expiredLogin.id } })).toBeNull();
    expect(await db.twoFactorLoginChallenge.findUnique({ where: { id: currentLogin.id } })).not.toBeNull();
    expect(await db.consentRecord.findUnique({ where: { id: consent.id } })).not.toBeNull();
  });
});
