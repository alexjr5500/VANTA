import { Request, Response, NextFunction } from 'express';
import { randomBytes, randomUUID, createCipheriv, createDecipheriv, createHash } from 'crypto';
import multer from 'multer';
import sharp from 'sharp';
import { prisma } from '../prisma';
import { AuthenticatedRequest } from '../security';
import { appendAuditLog } from '../security/auditLog';
import { adultBirthDateCutoff, ageEligibility, parseBirthDate } from '../security/ageEligibility';

const MAX_BYTES = 5 * 1024 * 1024;
const RETENTION_MS = 7 * 86400_000;
const RETRY_MS = 86400_000;
const METADATA_RETENTION_MS = 90 * 86400_000;
const METADATA_PURGE_BATCH = 100;
const clearHeldAccess = { heldAccessId: null, heldAccessBy: null, heldAccessSession: null, heldAccessPurpose: null, heldAccessExpiresAt: null, heldAccessApprovedBy: null } as const;
const clearCopy = { copyRequestId: null, copySessionId: null, copyExpiresAt: null, copyApprovedBy: null } as const;
const metadata = { id: true, status: true, createdAt: true, expiresAt: true, reviewedAt: true } as const;
// Date eligibility is calculated by UTC calendar day, including old records
// whose stored timestamp was not normalized to midnight.
function adultCutoffExclusive(now: Date): Date {
  const cutoff = adultBirthDateCutoff(now);
  cutoff.setUTCDate(cutoff.getUTCDate() + 1);
  return cutoff;
}
const pending = (now: Date) => ({ status: 'PENDING', expiresAt: { gt: now } });
const activeUnderage = (now: Date) => ({ status: 'ACTIVE', dateOfBirth: { gte: adultCutoffExclusive(now), lte: now } });
export function evidenceKey(): Buffer | null {
  const key = process.env.VANTA_AGE_REVIEW_KEY;
  return key && /^[a-fA-F0-9]{64}$/.test(key) ? Buffer.from(key, 'hex') : null;
}
const PILOT_PREFIX = 'synthetic-pilot-';
function pilotRequested(): boolean {
  return process.env.VANTA_AGE_REVIEW_PILOT_USER_ID !== undefined;
}
function pilotId(): string | null {
  const id = process.env.VANTA_AGE_REVIEW_PILOT_USER_ID;
  const a = process.env.VANTA_AGE_REVIEW_PILOT_SELFIE_SHA256;
  const b = process.env.VANTA_AGE_REVIEW_PILOT_ID_SHA256;
  return id && /^[a-zA-Z0-9_-]{1,128}$/.test(id) &&
    a && b && /^[a-f0-9]{64}$/.test(a) && /^[a-f0-9]{64}$/.test(b) && a !== b ? id : null;
}
export function ageReviewEnabled(): boolean {
  return !!evidenceKey() && (pilotRequested() ? !!pilotId() && process.env.VANTA_AGE_REVIEW_ENABLED === 'false' : process.env.VANTA_AGE_REVIEW_ENABLED === 'true');
}
function reviewAllowedFor(userId: string | undefined): boolean {
  return ageReviewEnabled() && !!userId && (!pilotRequested() || pilotId() === userId);
}
function pilotEvidenceMatches(selfie: Buffer, document: Buffer): boolean {
  if (!pilotRequested()) return true;
  return createHash('sha256').update(selfie).digest('hex') === process.env.VANTA_AGE_REVIEW_PILOT_SELFIE_SHA256 &&
    createHash('sha256').update(document).digest('hex') === process.env.VANTA_AGE_REVIEW_PILOT_ID_SHA256;
}
export function encryptAgeEvidence(bytes: Buffer, key: Buffer, context: string): Buffer {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(context));
  const encrypted = Buffer.concat([cipher.update(bytes), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), encrypted]);
}
export function decryptAgeEvidence(bytes: Uint8Array, key: Buffer, context: string): Buffer {
  const input = Buffer.from(bytes);
  const decipher = createDecipheriv('aes-256-gcm', key, input.subarray(0, 12));
  decipher.setAAD(Buffer.from(context));
  decipher.setAuthTag(input.subarray(12, 28));
  return Buffer.concat([decipher.update(input.subarray(28)), decipher.final()]);
}
export async function normalizeAgeEvidence(bytes: Buffer): Promise<Buffer> {
  if (!bytes.length || bytes.length > MAX_BYTES) throw new Error('Invalid image size');
  const raster = sharp(bytes, { limitInputPixels: 20_000_000, failOn: 'error' });
  const info = await raster.metadata();
  if (!['jpeg', 'png', 'webp'].includes(info.format || '') || (info.pages || 1) !== 1 || !info.width || !info.height || Math.min(info.width, info.height) < 240) throw new Error('Invalid image');
  const result = await raster.rotate().resize({ width: 2200, height: 2200, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 90 }).toBuffer();
  if (result.length > MAX_BYTES) throw new Error('Image too large');
  return result;
}
export function verifiedAdultDob(claimed: Date, value: unknown): Date | null {
  const dob = parseBirthDate(value);
  return dob && dob.getTime() === claimed.getTime() && ageEligibility(dob) === 'adult' ? dob : null;
}
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_BYTES, files: 2, fields: 2, parts: 5, fieldSize: 100 } }).fields([{ name: 'selfie', maxCount: 1 }, { name: 'identityDocument', maxCount: 1 }]);
export function reviewUpload(req: Request, res: Response, next: NextFunction): void {
  res.setHeader('Cache-Control', 'no-store');
  if (!reviewAllowedFor((req as AuthenticatedRequest).user?.userId)) { res.status(503).json({ error: 'Secure age review is temporarily unavailable.' }); return; }
  if (!req.is('multipart/form-data')) { res.status(415).json({ error: 'Submit two image files.' }); return; }
  upload(req, res, err => {
    if (err) { res.status(400).json({ error: 'Upload two JPEG, PNG or WebP images, each up to 5 MB.' }); return; }
    next();
  });
}
export async function sweepAgeReviews(): Promise<void> {
  const now = new Date();
  // Obsolete evidence cannot be used after a DOB change or natural adulthood.
  // Compare the recorded and current DOB in the database, not in a stale
  // application snapshot. Keep the cleanup active even when rollout is off.
  await prisma.$executeRaw`
    UPDATE "AgeEligibilityReview" AS r
    SET "status" = 'EXPIRED', "closedAt" = LEAST(r."expiresAt", ${now}), "selfie" = NULL,
        "identityDocument" = NULL, "viewedBy" = NULL,
        "copyRequestId" = NULL, "copySessionId" = NULL, "copyExpiresAt" = NULL, "copyApprovedBy" = NULL
    FROM "User" AS u
    WHERE r."userId" = u."id" AND r."status" = 'PENDING'
      AND (r."expiresAt" <= ${now}
        OR u."dateOfBirth" < ${adultCutoffExclusive(now)}
        OR u."dateOfBirth" IS DISTINCT FROM r."originalDob")
  `;
  // Delete only closed, evidence-free, unheld rows. Bounded row locks serialize
  // with other workers and hold/release. Do not modify account DOB or audit logs.
  const cutoff = new Date(now.getTime() - METADATA_RETENTION_MS);
  await prisma.$executeRaw`
    WITH candidates AS (
      SELECT r."id" FROM "AgeEligibilityReview" AS r
      WHERE r."status" IN ('APPROVED', 'REJECTED', 'EXPIRED')
        AND r."closedAt" <= ${cutoff}
        AND r."holdReference" IS NULL
        AND r."selfie" IS NULL AND r."identityDocument" IS NULL
        AND r."heldSelfie" IS NULL AND r."heldIdentityDocument" IS NULL
        AND r."copyRequestId" IS NULL AND r."heldAccessId" IS NULL
      ORDER BY r."closedAt", r."id"
      LIMIT ${METADATA_PURGE_BATCH}
      FOR UPDATE SKIP LOCKED
    )
    DELETE FROM "AgeEligibilityReview" AS r
    USING candidates AS c WHERE r."id" = c."id"
  `;
}
function safeStatus(row: { status: string; expiresAt: Date } | null) {
  return row && row.status === 'PENDING' && row.expiresAt <= new Date() ? { ...row, status: 'EXPIRED' } : row;
}
export async function ownAgeReview(req: AuthenticatedRequest, res: Response): Promise<void> {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const row = await prisma.ageEligibilityReview.findUnique({ where: { userId: req.user!.userId }, select: metadata });
    res.json({ enabled: reviewAllowedFor(req.user!.userId), syntheticPilot: pilotRequested() && reviewAllowedFor(req.user!.userId), evidenceCopyEnabled: ageEvidenceCopyEnabled(), review: safeStatus(row) });
  } catch { res.status(503).json({ error: 'Age review unavailable.' }); }
}
export async function submitAgeReview(req: AuthenticatedRequest, res: Response): Promise<void> {
  res.setHeader('Cache-Control', 'no-store');
  const key = evidenceKey();
  if (!reviewAllowedFor(req.user!.userId) || !key) { res.status(503).json({ error: 'Secure age review unavailable.' }); return; }
  const userId = req.user!.userId;
  const dob = parseBirthDate(req.body?.dateOfBirth);
  const files = req.files as Record<string, Express.Multer.File[]> | undefined;
  if (!dob || ageEligibility(dob) !== 'adult' || req.body?.acknowledged !== 'true' || !files?.selfie?.[0] || !files?.identityDocument?.[0]) {
    res.status(400).json({ error: 'Provide your actual adult birth date, selfie, photo ID and acknowledgement.' }); return;
  }
  if (!pilotEvidenceMatches(files.selfie[0].buffer, files.identityDocument[0].buffer)) { res.status(400).json({ error: 'Use only the exact synthetic pilot PNG files.' }); return; }
  let selfie: Buffer, document: Buffer;
  try {
    selfie = await normalizeAgeEvidence(files.selfie[0].buffer);
    document = await normalizeAgeEvidence(files.identityDocument[0].buffer);
    if (selfie.equals(document)) throw new Error('Duplicate evidence');
  } catch { res.status(400).json({ error: 'Provide two distinct, readable photo images.' }); return; }
  try {
    const result = await prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT 1::int FROM (SELECT pg_advisory_xact_lock(hashtext(${'age-review:' + userId})::bigint)) AS lock_row`;
      await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${userId} FOR UPDATE`;
      const user = await tx.user.findUnique({ where: { id: userId }, select: { dateOfBirth: true, status: true } });
      if (!user || user.status !== 'ACTIVE' || !user.dateOfBirth || ageEligibility(user.dateOfBirth) !== 'underage') return null;
      const now = new Date();
      const existing = await tx.ageEligibilityReview.findUnique({ where: { userId }, select: { ...metadata, holdReference: true } });
      if (existing?.holdReference) return null;
      if (pilotRequested() && existing && !existing.id.startsWith(PILOT_PREFIX)) return null;
      if (existing?.status === 'PENDING' && existing.expiresAt > now) return existing;
      if (existing?.status === 'APPROVED' || (existing?.reviewedAt && now.getTime() - existing.reviewedAt.getTime() < RETRY_MS)) return null;
      // Server-generated persistent marker prevents future approval even after pilot removal.
      const id = (pilotRequested() ? PILOT_PREFIX : '') + randomUUID();
      const data = { id, userId, claimedDob: dob, originalDob: user.dateOfBirth, status: 'PENDING', selfie: encryptAgeEvidence(selfie, key, id + ':selfie'), identityDocument: encryptAgeEvidence(document, key, id + ':id'), expiresAt: new Date(now.getTime() + RETENTION_MS), createdAt: now, viewedBy: null, reviewedBy: null, reviewedAt: null };
      if (existing) await tx.ageEligibilityReview.delete({ where: { id: existing.id } });
      const row = await tx.ageEligibilityReview.create({ data, select: metadata });
      await appendAuditLog(tx, { userId, action: 'AGE_REVIEW_SUBMITTED', metadata: { reviewId: id } });
      return row;
    });
    if (!result) { res.status(409).json({ error: 'Review unavailable for this account or retry interval.' }); return; }
    res.status(201).json({ review: result });
  } catch { res.status(503).json({ error: 'Could not securely submit review. Try again.' }); }
}
export async function adminAgeReviews(req: AuthenticatedRequest, res: Response): Promise<void> {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const holdMonitoringAllowed = ['CEO', 'SUPER_ADMIN'].includes(req.user?.role || '');
    if (!ageReviewEnabled()) { res.json({ enabled: false, evidenceCopyEnabled: ageEvidenceCopyEnabled(), heldAccessEnabled: holdMonitoringAllowed && heldEvidenceAccessEnabled(), holdMonitoringAllowed, reviews: [] }); return; }
    const now = new Date();
    const rows = await prisma.ageEligibilityReview.findMany({ where: { ...pending(now), ...(pilotRequested() ? { userId: pilotId()!, id: { startsWith: PILOT_PREFIX } } : {}), user: activeUnderage(now) }, orderBy: { createdAt: 'asc' }, take: 100, select: { ...metadata, claimedDob: true, user: { select: { id: true, username: true } } } });
    res.json({ enabled: ageReviewEnabled(), evidenceCopyEnabled: ageEvidenceCopyEnabled(), holdMonitoringAllowed, reviews: rows.map(row => ({ ...row, syntheticPilot: row.id.startsWith(PILOT_PREFIX) })) });
  } catch { res.status(503).json({ error: 'Review queue unavailable.' }); }
}
export async function adminAgeEvidence(req: AuthenticatedRequest, res: Response): Promise<void> {
  res.setHeader('Cache-Control', 'no-store');
  const key = evidenceKey();
  if (!ageReviewEnabled() || !key) { res.status(503).json({ error: 'Evidence unavailable.' }); return; }
  try {
    const evidence = await prisma.$transaction(async tx => {
      const target = await tx.ageEligibilityReview.findUnique({ where: { id: req.params.id }, select: { userId: true } });
      if (!target || !reviewAllowedFor(target.userId) || (pilotRequested() && !req.params.id.startsWith(PILOT_PREFIX)) || target.userId === req.user!.userId) return null;
      // Serialize with DOB correction and account erasure before releasing evidence.
      await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${target.userId} FOR UPDATE`;
      const now = new Date();
      const row = await tx.ageEligibilityReview.findFirst({ where: { id: req.params.id, ...pending(now), user: activeUnderage(now) }, select: { id: true, originalDob: true, selfie: true, identityDocument: true, user: { select: { dateOfBirth: true } } } });
      if (!row?.selfie || !row.identityDocument || row.user.dateOfBirth?.getTime() !== row.originalDob.getTime()) return null;
      const selfie = decryptAgeEvidence(row.selfie, key, row.id + ':selfie').toString('base64');
      const identityDocument = decryptAgeEvidence(row.identityDocument, key, row.id + ':id').toString('base64');
      const changed = await tx.ageEligibilityReview.updateMany({ where: { id: row.id, ...pending(new Date()) }, data: { viewedBy: req.user!.userId } });
      if (changed.count !== 1) return null;
      await appendAuditLog(tx, { userId: req.user!.userId, action: 'AGE_REVIEW_EVIDENCE_VIEWED', metadata: { reviewId: row.id } });
      return { selfie, identityDocument };
    });
    if (!evidence) { res.status(404).json({ error: 'Evidence unavailable.' }); return; }
    res.json(evidence);
  } catch { res.status(503).json({ error: 'Evidence unavailable.' }); }
}
export async function decideAgeReview(req: AuthenticatedRequest, res: Response): Promise<void> {
  res.setHeader('Cache-Control', 'no-store');
  if (!ageReviewEnabled()) { res.status(503).json({ error: 'Age review unavailable.' }); return; }
  const decision = req.body?.decision;
  if ((pilotRequested() || req.params.id.startsWith(PILOT_PREFIX)) && decision !== 'REJECTED') { res.status(400).json({ error: 'Synthetic pilot cases can only be rejected.', code: 'AGE_REVIEW_SYNTHETIC_REJECT_ONLY' }); return; }
  const actor = req.user!.userId;
  if (!['APPROVED', 'REJECTED'].includes(decision) || req.body?.confirmed !== true) { res.status(400).json({ error: 'Confirm the evidence review.' }); return; }
  try {
    const result = await prisma.$transaction(async tx => {
      const target = await tx.ageEligibilityReview.findUnique({ where: { id: req.params.id }, select: { userId: true } });
      if (!target || !reviewAllowedFor(target.userId) || (pilotRequested() && !req.params.id.startsWith(PILOT_PREFIX))) return false;
      await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${target.userId} FOR UPDATE`;
      const row = await tx.ageEligibilityReview.findFirst({ where: { id: req.params.id, ...pending(new Date()), viewedBy: actor }, select: { id: true, userId: true, claimedDob: true, originalDob: true, user: { select: { status: true, dateOfBirth: true } } } });
      if (!row || row.userId === actor || row.user.status !== 'ACTIVE' || row.user.dateOfBirth?.getTime() !== row.originalDob.getTime() || ageEligibility(row.originalDob) !== 'underage') return false;
      const dob = decision === 'APPROVED' ? verifiedAdultDob(row.claimedDob, req.body?.verifiedDob) : null;
      if (decision === 'APPROVED' && !dob) return false;
      const now = new Date();
      const updated = await tx.ageEligibilityReview.updateMany({ where: { id: row.id, ...pending(now), viewedBy: actor, selfie: { not: null }, identityDocument: { not: null } }, data: { status: decision, reviewedBy: actor, reviewedAt: now, closedAt: now, selfie: null, identityDocument: null, viewedBy: null, ...clearCopy } });
      if (updated.count !== 1) return false;
      if (dob) {
        const birthday = dob.toISOString().slice(5, 10);
        const age = now.getUTCFullYear() - dob.getUTCFullYear() - (now.toISOString().slice(5, 10) < birthday ? 1 : 0);
        const changed = await tx.user.updateMany({ where: { id: row.userId, status: 'ACTIVE', dateOfBirth: row.originalDob }, data: { dateOfBirth: dob, age } });
        if (changed.count !== 1) throw new Error('Account changed');
      }
      await appendAuditLog(tx, { userId: actor, action: 'AGE_REVIEW_' + decision, metadata: { reviewId: row.id, targetUserId: row.userId } });
      return true;
    });
    if (!result) { res.status(409).json({ error: 'Review changed, evidence was not opened, or the confirmed date is ineligible.' }); return; }
    res.json({ status: decision });
  } catch { res.status(503).json({ error: 'Could not finalize review.' }); }
}

/** Preservation is independent of appeal rollout; no image is returned.
 * The caller must be an MFA-verified, explicitly designated senior admin.
 * Both operations serialize with account erasure and review decisions.
 */
export async function placeAgeEvidenceHold(req: AuthenticatedRequest, res: Response): Promise<void> {
  res.setHeader('Cache-Control', 'no-store');
  const actor = req.user!.userId;
  const reason = req.body?.reason;
  if (!['LEGAL_CLAIM', 'REGULATORY_REQUEST'].includes(reason) || req.body?.confirmed !== true) {
    res.status(400).json({ error: 'Confirm an authorized preservation reason.' }); return;
  }
  try {
    const result = await prisma.$transaction(async tx => {
      const target = await tx.ageEligibilityReview.findUnique({ where: { id: req.params.id }, select: { userId: true } });
      if (!target || target.userId === actor) return null;
      await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${target.userId} FOR UPDATE`;
      const reference = randomUUID();
      const reviewAt = new Date(Date.now() + 30 * 86400_000);
      const changed = await tx.$executeRaw`
        UPDATE "AgeEligibilityReview" SET "holdReference" = ${reference},
          "holdReason" = ${reason}, "holdPlacedBy" = ${actor}, "holdReviewAt" = ${reviewAt}, "holdOverdueNotifiedAt" = NULL,
          "heldSelfie" = "selfie", "heldIdentityDocument" = "identityDocument"
        WHERE "id" = ${req.params.id} AND "status" = 'PENDING'
          AND "holdReference" IS NULL AND "selfie" IS NOT NULL AND "identityDocument" IS NOT NULL
      `;
      if (changed !== 1) return null;
      await appendAuditLog(tx, { userId: actor, action: 'AGE_REVIEW_HOLD_PLACED', metadata: { reviewId: req.params.id, reference, reason, reviewAt: reviewAt.toISOString() } });
      return { reference, reviewAt };
    });
    if (!result) { res.status(409).json({ error: 'Evidence is no longer available or already preserved.' }); return; }
    res.status(201).json(result);
  } catch { res.status(503).json({ error: 'Preservation unavailable.' }); }
}

export async function releaseAgeEvidenceHold(req: AuthenticatedRequest, res: Response): Promise<void> {
  res.setHeader('Cache-Control', 'no-store');
  const actor = req.user!.userId;
  if (req.body?.confirmed !== true || typeof req.body?.reference !== 'string') {
    res.status(400).json({ error: 'Confirm the preservation reference.' }); return;
  }
  try {
    const released = await prisma.$transaction(async tx => {
      const target = await tx.ageEligibilityReview.findUnique({ where: { id: req.params.id }, select: { userId: true } });
      if (!target || target.userId === actor) return false;
      await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${target.userId} FOR UPDATE`;
      const row = await tx.ageEligibilityReview.findUnique({ where: { id: req.params.id }, select: { holdReference: true, holdPlacedBy: true, user: { select: { status: true } } } });
      if (!row?.holdReference || row.holdReference !== req.body.reference || row.holdPlacedBy === actor) return false;
      const changed = await tx.ageEligibilityReview.updateMany({
        where: { id: req.params.id, holdReference: row.holdReference },
        data: { holdReference: null, holdReason: null, holdPlacedBy: null, holdReviewAt: null, holdOverdueNotifiedAt: null, heldSelfie: null, heldIdentityDocument: null, ...clearHeldAccess },
      });
      if (changed.count !== 1) return false;
      if (row.user.status === 'DELETED') await tx.ageEligibilityReview.deleteMany({ where: { id: req.params.id, holdReference: null } });
      await appendAuditLog(tx, { userId: actor, action: 'AGE_REVIEW_HOLD_RELEASED', metadata: { reviewId: req.params.id, reference: row.holdReference } });
      return true;
    });
    if (!released) { res.status(409).json({ error: 'Preservation changed or independent release is required.' }); return; }
    res.json({ released: true });
  } catch { res.status(503).json({ error: 'Release unavailable.' }); }
}

/** Owner evidence delivery is separate from ordinary review and preservation.
 * A request is tied to the authenticated session, approved by a senior MFA
 * reviewer after independent identity/ownership checks, then consumed once.
 * No URL, bearer grant, saved plaintext, or held evidence is returned.
 */
export function ageEvidenceCopyEnabled(): boolean {
  return !pilotRequested() && process.env.VANTA_AGE_EVIDENCE_COPY_ENABLED === 'true' && !!evidenceKey();
}
const copyWindowMs = 10 * 60_000;
function privateCopyResponse(res: Response): void {
  res.setHeader('Cache-Control', 'no-store, private, max-age=0');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('X-Content-Type-Options', 'nosniff');
}
export async function ownerAgeEvidenceCopy(req: AuthenticatedRequest, res: Response): Promise<void> {
  privateCopyResponse(res);
  const key = evidenceKey();
  if (!ageEvidenceCopyEnabled() || !key) { res.status(503).json({ error: 'Secure evidence copy unavailable.' }); return; }
  const { userId, sessionId } = req.user!;
  const action = req.body?.action;
  if (!['request','status','redeem','cancel'].includes(action)) { res.status(400).json({ error: 'Invalid evidence-copy action.' }); return; }
  try {
    const result = await prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${userId} FOR UPDATE`;
      // Lock the evidence row as well: the expiry sweep does not lock User.
      await tx.$queryRaw`SELECT id FROM "AgeEligibilityReview" WHERE "userId" = ${userId} FOR UPDATE`;
      const now = new Date();
      const row = await tx.ageEligibilityReview.findUnique({ where: { userId }, select: {
        id: true, status: true, expiresAt: true, originalDob: true, selfie: true, identityDocument: true,
        copyRequestId: true, copySessionId: true, copyExpiresAt: true, copyApprovedBy: true,
        user: { select: { status: true, dateOfBirth: true } },
      } });
      const session = await tx.session.findFirst({ where: { id: sessionId, userId, expiresAt: { gt: now } }, select: { id: true } });
      if (!session || !row || row.user.status !== 'ACTIVE' || row.status !== 'PENDING' ||
          row.expiresAt <= now || !row.selfie || !row.identityDocument ||
          row.user.dateOfBirth?.getTime() !== row.originalDob.getTime() || ageEligibility(row.originalDob, now) !== 'underage') return null;
      const live = !!row.copyRequestId && !!row.copyExpiresAt && row.copyExpiresAt > now;
      const own = live && row.copySessionId === sessionId;
      if (action === 'request') {
        if (own) return { requestId: row.copyRequestId, expiresAt: row.copyExpiresAt, approved: !!row.copyApprovedBy };
        if (live) return null;
        const requestId = randomUUID();
        const expiresAt = new Date(Math.min(now.getTime() + copyWindowMs, row.expiresAt.getTime()));
        await tx.ageEligibilityReview.updateMany({ where: { id: row.id }, data: { copyRequestId: requestId, copySessionId: sessionId, copyExpiresAt: expiresAt, copyApprovedBy: null } });
        await appendAuditLog(tx, { userId, action: 'AGE_EVIDENCE_COPY_REQUESTED', metadata: { reviewId: row.id, requestId } });
        return { requestId, expiresAt, approved: false };
      }
      if (action === 'status') return own ? { requestId: row.copyRequestId, expiresAt: row.copyExpiresAt, approved: !!row.copyApprovedBy } : { requestId: null, approved: false };
      if (!own || req.body?.requestId !== row.copyRequestId) return null;
      if (action === 'cancel') {
        await tx.ageEligibilityReview.updateMany({ where: { id: row.id }, data: clearCopy });
        await appendAuditLog(tx, { userId, action: 'AGE_EVIDENCE_COPY_CANCELLED', metadata: { reviewId: row.id, requestId: row.copyRequestId } });
        return { cancelled: true };
      }
      if (!row.copyApprovedBy) return null;
      const selfie = decryptAgeEvidence(row.selfie, key, row.id + ':selfie').toString('base64');
      const identityDocument = decryptAgeEvidence(row.identityDocument, key, row.id + ':id').toString('base64');
      // Consume before delivery. If the response is lost, require a new approval.
      await tx.ageEligibilityReview.updateMany({ where: { id: row.id }, data: clearCopy });
      await appendAuditLog(tx, { userId, action: 'AGE_EVIDENCE_COPY_DELIVERED', metadata: { reviewId: row.id, requestId: row.copyRequestId } });
      return { selfie, identityDocument };
    });
    if (!result) { res.status(409).json({ error: 'Evidence or authorization unavailable.' }); return; }
    res.json(result);
  } catch { res.status(503).json({ error: 'Secure evidence copy unavailable.' }); }
}

export async function adminAgeEvidenceCopy(req: AuthenticatedRequest, res: Response): Promise<void> {
  privateCopyResponse(res);
  if (!ageEvidenceCopyEnabled()) { res.status(503).json({ error: 'Secure evidence copy unavailable.' }); return; }
  const actor = req.user!.userId;
  const { action, requestId, confirmed } = req.body || {};
  if (!['approve','revoke'].includes(action) || typeof requestId !== 'string' || confirmed !== true) {
    res.status(400).json({ error: 'Confirm the verified recipient or revocation.' }); return;
  }
  try {
    const result = await prisma.$transaction(async tx => {
      const target = await tx.ageEligibilityReview.findUnique({ where: { id: req.params.id }, select: { userId: true } });
      if (!target || target.userId === actor) return false;
      await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${target.userId} FOR UPDATE`;
      await tx.$queryRaw`SELECT id FROM "AgeEligibilityReview" WHERE id = ${req.params.id} FOR UPDATE`;
      const now = new Date();
      const row = await tx.ageEligibilityReview.findUnique({ where: { id: req.params.id }, select: {
        id: true, userId: true, status: true, originalDob: true, expiresAt: true, copyRequestId: true,
        copySessionId: true, copyExpiresAt: true, copyApprovedBy: true,
        user: { select: { status: true, dateOfBirth: true } },
      } });
      if (!row || row.copyRequestId !== requestId) return false;
      if (action === 'approve') {
        if (row.copyApprovedBy || !row.copySessionId || !row.copyExpiresAt || row.copyExpiresAt <= now ||
            row.status !== 'PENDING' || row.expiresAt <= now || row.user.status !== 'ACTIVE' ||
            row.user.dateOfBirth?.getTime() !== row.originalDob.getTime() || ageEligibility(row.originalDob, now) !== 'underage') return false;
        const session = await tx.session.findFirst({ where: { id: row.copySessionId, userId: row.userId, expiresAt: { gt: now } }, select: { id: true } });
        if (!session) return false;
      }
      const changed = await tx.ageEligibilityReview.updateMany({
        where: { id: row.id, copyRequestId: requestId, ...(action === 'approve' ? { selfie: { not: null }, identityDocument: { not: null } } : {}) },
        data: action === 'approve' ? { copyApprovedBy: actor } : clearCopy,
      });
      if (changed.count !== 1) return false;
      await appendAuditLog(tx, { userId: actor, action: action === 'approve' ? 'AGE_EVIDENCE_COPY_APPROVED' : 'AGE_EVIDENCE_COPY_REVOKED', metadata: { reviewId: row.id, requestId } });
      return true;
    });
    if (!result) { res.status(409).json({ error: 'Evidence-copy request unavailable.' }); return; }
    res.json({ success: true });
  } catch { res.status(503).json({ error: 'Evidence-copy authorization unavailable.' }); }
}

/** Durable, bounded reminder: every overdue hold is audited once per review
 * deadline. Multiple workers may run concurrently; row locks and the durable
 * marker prevent duplicates. The monitor never releases or reads evidence.
 */
export async function monitorAgeEvidenceHolds(now = new Date()): Promise<number> {
  return prisma.$transaction(async tx => {
    const rows = await tx.$queryRaw<Array<{id:string; holdReference:string}>>`
      SELECT id, "holdReference" FROM "AgeEligibilityReview"
      WHERE "holdReference" IS NOT NULL AND "holdReviewAt" <= ${now}
        AND "holdOverdueNotifiedAt" IS NULL
      ORDER BY "holdReviewAt", id LIMIT 20 FOR UPDATE SKIP LOCKED
    `;
    for (const row of rows) {
      const changed = await tx.ageEligibilityReview.updateMany({
        where: { id: row.id, holdReference: row.holdReference, holdReviewAt: { lte: now }, holdOverdueNotifiedAt: null },
        data: { holdOverdueNotifiedAt: now },
      });
      if (changed.count !== 1) throw new Error('Hold changed during monitoring');
      await appendAuditLog(tx, { action: 'AGE_REVIEW_HOLD_OVERDUE', severity: 'WARNING', metadata: { reviewId: row.id, reference: row.holdReference } });
    }
    return rows.length;
  }, { timeout: 30_000 });
}

/** Metadata only; never return identity images, DOB or requester identity. */
export async function adminAgeEvidenceHolds(_req: AuthenticatedRequest, res: Response): Promise<void> {
  res.setHeader('Cache-Control', 'no-store, private, max-age=0');
  try {
    const now = new Date();
    const [total, overdue, rows] = await prisma.$transaction([
      prisma.ageEligibilityReview.count({ where: { holdReference: { not: null } } }),
      prisma.ageEligibilityReview.count({ where: { holdReference: { not: null }, holdReviewAt: { lte: now } } }),
      prisma.ageEligibilityReview.findMany({
        where: { holdReference: { not: null } },
        orderBy: [{ holdReviewAt: 'asc' }, { id: 'asc' }], take: 100,
        select: { id: true, holdReference: true, holdReason: true, holdReviewAt: true, holdOverdueNotifiedAt: true },
      }),
    ]);
    res.json({ total, overdue, checkedAt: now, holds: rows.map(row => ({ ...row, overdue: !!row.holdReviewAt && row.holdReviewAt <= now })) });
  } catch { res.status(503).json({ error: 'Evidence-hold monitoring unavailable.' }); }
}

/** Preserved evidence has its own rollout and two-person, session-bound grant.
 * Only a confirmed custodian purpose is allowed. This does not release a hold,
 * approve an appeal, or authorize onward disclosure.
 */
export function heldEvidenceAccessEnabled(): boolean {
  return !pilotRequested() && process.env.VANTA_AGE_HELD_ACCESS_ENABLED === 'true' && !!evidenceKey();
}
export async function adminHeldEvidenceAccess(req: AuthenticatedRequest, res: Response): Promise<void> {
  privateCopyResponse(res);
  const key = evidenceKey();
  if (!heldEvidenceAccessEnabled() || !key) { res.status(503).json({ error: 'Held-evidence access unavailable.' }); return; }
  const { userId: actor, sessionId } = req.user!;
  const { action, reference, requestId, purpose, confirmed } = req.body || {};
  if (!['request','status','approve','revoke','redeem'].includes(action) ||
      typeof reference !== 'string' || (action !== 'status' && confirmed !== true)) {
    res.status(400).json({ error: 'Confirm the preservation reference and authorized action.' }); return;
  }
  try {
    const result = await prisma.$transaction(async tx => {
      const target = await tx.ageEligibilityReview.findUnique({ where: { id: req.params.id }, select: { userId: true } });
      if (!target || target.userId === actor) return null;
      await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${target.userId} FOR UPDATE`;
      await tx.$queryRaw`SELECT id FROM "AgeEligibilityReview" WHERE id = ${req.params.id} FOR UPDATE`;
      const now = new Date();
      const row = await tx.ageEligibilityReview.findUnique({ where: { id: req.params.id }, select: {
        id: true, holdReference: true, holdReason: true, heldAccessId: true, heldAccessBy: true,
        heldAccessSession: true, heldAccessPurpose: true, heldAccessExpiresAt: true, heldAccessApprovedBy: true,
      } });
      if (!row?.holdReference || row.holdReference !== reference) return null;
      const session = await tx.session.findFirst({ where: { id: sessionId, userId: actor, expiresAt: { gt: now } }, select: { id: true } });
      if (!session) return null;
      const live = !!row.heldAccessId && !!row.heldAccessExpiresAt && row.heldAccessExpiresAt > now;
      const own = live && row.heldAccessBy === actor && row.heldAccessSession === sessionId;
      const status = () => ({
        requestId: live ? row.heldAccessId : null, expiresAt: live ? row.heldAccessExpiresAt : null,
        purpose: live ? row.heldAccessPurpose : null, approved: live && !!row.heldAccessApprovedBy,
        own, canApprove: live && row.heldAccessBy !== actor && !row.heldAccessApprovedBy,
      });
      if (action === 'status') return status();
      if (action === 'request') {
        if (purpose !== row.holdReason && purpose !== 'PRIVACY_ACCESS_REVIEW') return null;
        if (own) return status();
        if (live) return null;
        const id = randomUUID(), expiresAt = new Date(now.getTime() + 5 * 60_000);
        await tx.ageEligibilityReview.updateMany({ where: { id: row.id }, data: {
          heldAccessId: id, heldAccessBy: actor, heldAccessSession: sessionId, heldAccessPurpose: purpose,
          heldAccessExpiresAt: expiresAt, heldAccessApprovedBy: null,
        } });
        await appendAuditLog(tx, { userId: actor, action: 'AGE_HELD_ACCESS_REQUESTED', metadata: { reviewId: row.id, reference, requestId: id, purpose } });
        return { requestId: id, expiresAt, purpose, approved: false, own: true, canApprove: false };
      }
      if (!live || requestId !== row.heldAccessId) return null;
      if (action === 'approve') {
        if (row.heldAccessBy === actor || row.heldAccessApprovedBy || !row.heldAccessSession || !row.heldAccessBy) return null;
        const requester = await tx.user.findFirst({ where: { id: row.heldAccessBy, status: 'ACTIVE', role: { in: ['CEO','SUPER_ADMIN'] } }, select: { id: true } });
        const requesterSession = await tx.session.findFirst({ where: { id: row.heldAccessSession, userId: row.heldAccessBy, expiresAt: { gt: now } }, select: { id: true } });
        if (!requester || !requesterSession) return null;
        await tx.ageEligibilityReview.updateMany({ where: { id: row.id }, data: { heldAccessApprovedBy: actor } });
        await appendAuditLog(tx, { userId: actor, action: 'AGE_HELD_ACCESS_APPROVED', metadata: { reviewId: row.id, reference, requestId } });
        return { success: true };
      }
      if (action === 'revoke') {
        await tx.ageEligibilityReview.updateMany({ where: { id: row.id }, data: clearHeldAccess });
        await appendAuditLog(tx, { userId: actor, action: 'AGE_HELD_ACCESS_REVOKED', metadata: { reviewId: row.id, reference, requestId } });
        return { success: true };
      }
      if (!own || !row.heldAccessApprovedBy || row.heldAccessApprovedBy === actor) return null;
      const approver = await tx.user.findFirst({ where: { id: row.heldAccessApprovedBy, status: 'ACTIVE', role: { in: ['CEO','SUPER_ADMIN'] } }, select: { id: true } });
      if (!approver) return null;
      const bytes = await tx.ageEligibilityReview.findUnique({ where: { id: row.id }, select: { heldSelfie: true, heldIdentityDocument: true } });
      if (!bytes?.heldSelfie || !bytes.heldIdentityDocument) return null;
      const selfie = decryptAgeEvidence(bytes.heldSelfie, key, row.id + ':selfie').toString('base64');
      const identityDocument = decryptAgeEvidence(bytes.heldIdentityDocument, key, row.id + ':id').toString('base64');
      await tx.ageEligibilityReview.updateMany({ where: { id: row.id }, data: clearHeldAccess });
      await appendAuditLog(tx, { userId: actor, action: 'AGE_HELD_ACCESS_VIEWED', metadata: { reviewId: row.id, reference, requestId } });
      return { selfie, identityDocument };
    });
    if (!result) { res.status(409).json({ error: 'Held evidence or authorization unavailable.' }); return; }
    res.json(result);
  } catch { res.status(503).json({ error: 'Held-evidence access unavailable.' }); }
}
