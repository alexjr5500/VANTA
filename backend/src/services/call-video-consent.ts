import { randomUUID } from 'node:crypto';
import { prisma } from '../prisma';

export const VIDEO_REQUEST_TIMEOUT_MS = 30_000;

export interface CallParticipants {
  callId: string;
  conversationId: string;
  userId: string;
  peerId: string;
}

const participants = ({ callId, conversationId, userId, peerId }: CallParticipants) => ({
  callId, conversationId,
  OR: [
    { callerId: userId, calleeId: peerId },
    { callerId: peerId, calleeId: userId },
  ],
});

/** Only SDP of the expected type is accepted. Voice offers/answers must never
 * establish a video m-line, even a disabled one that could later be reused. */
export function validCallDescription(value: unknown, type: 'offer' | 'answer', videoAllowed: boolean): boolean {
  if (!value || typeof value !== 'object') return false;
  const { type: descriptionType, sdp } = value as { type?: unknown; sdp?: unknown };
  return descriptionType === type && typeof sdp === 'string' && sdp.length > 0 && sdp.length <= 128_000 &&
    /^v=0(?:\r?\n|$)/.test(sdp) && (videoAllowed || !/^\s*m=video(?:\s|$)/im.test(sdp));
}

export async function requestVideoUpgrade(scope: CallParticipants) {
  const now = new Date();
  const requestId = randomUUID();
  const expiresAt = new Date(now.getTime() + VIDEO_REQUEST_TIMEOUT_MS);
  const result = await prisma.callSession.updateMany({
    where: {
      AND: [
        participants(scope),
        { status: 'ANSWERED', type: 'VOICE', videoUpgradeAcceptedAt: null },
        { OR: [{ videoUpgradeExpiresAt: null }, { videoUpgradeExpiresAt: { lte: now } }] },
      ],
    },
    data: {
      videoUpgradeRequestId: requestId,
      videoUpgradeRequesterId: scope.userId,
      videoUpgradeExpiresAt: expiresAt,
    },
  });
  return result.count === 1 ? { requestId, requesterId: scope.userId, expiresAt: expiresAt.getTime() } : null;
}

export type UpgradeDecision = 'accept' | 'decline' | 'cancel';

export async function resolveVideoUpgrade(scope: CallParticipants, requestId: string, decision: UpgradeDecision) {
  // Only the OTHER participant can accept/decline; only the requester can cancel.
  const requesterId = decision === 'cancel' ? scope.userId : scope.peerId;
  const now = new Date();
  const result = await prisma.callSession.updateMany({
    where: {
      ...participants(scope),
      status: 'ANSWERED',
      type: 'VOICE',
      videoUpgradeRequestId: requestId,
      videoUpgradeRequesterId: requesterId,
      videoUpgradeExpiresAt: { gt: now },
      videoUpgradeAcceptedAt: null,
    },
    data: decision === 'accept' ? {
      type: 'VIDEO',
      videoUpgradeAcceptedAt: now,
      videoUpgradeExpiresAt: null,
    } : { videoUpgradeExpiresAt: null },
  });
  return result.count === 1;
}

export async function canRelayVideo(scope: CallParticipants): Promise<boolean> {
  const session = await prisma.callSession.findFirst({
    where: { ...participants(scope), status: 'ANSWERED', type: 'VIDEO' },
    select: { id: true },
  });
  return !!session;
}
