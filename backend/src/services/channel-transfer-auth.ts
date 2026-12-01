import { prisma } from "../prisma";
import { CryptoUtils } from "../security/crypto";
import { twoFactorAuth } from "../security/twoFactorAuth";
import { AppError } from "../utils/api-error";

/** Only a fresh, server-verified password and consumed authenticator code can
 * authorize this sensitive operation. Never return or log this proof. */
export type ChannelTransferProof = { sessionId: string; passwordHash: string; twoFactorSecret: string };

export async function authorizeChannelTransfer(channelId: string, ownerId: string, sessionId: string, targetUserId: unknown, password: unknown, code: unknown): Promise<ChannelTransferProof> {
  if (!sessionId) throw new AppError(401, "UNAUTHORIZED", "Sign in again to transfer ownership.");
  if (typeof targetUserId !== "string" || !targetUserId.trim() || targetUserId === ownerId) throw new AppError(400, "VALIDATION_ERROR", "Choose another channel member.");
  const channel = await prisma.channel.findUnique({ where: { id: channelId }, select: { ownerId: true } });
  if (channel?.ownerId !== ownerId) throw new AppError(403, "FORBIDDEN", "Only the current channel owner can transfer ownership.");
  if (typeof password !== "string" || !password || password.length > 1024 || typeof code !== "string" || !/^\d{6}$/.test(code)) throw new AppError(400, "VALIDATION_ERROR", "Enter your current password and a fresh six-digit authenticator code.");
  const account = await prisma.user.findUnique({ where: { id: ownerId }, select: { passwordHash: true, status: true, lockedUntil: true, twoFactorEnabled: true, twoFactorSecret: true } });
  if (!account?.passwordHash || account.status !== "ACTIVE" || (account.lockedUntil && account.lockedUntil > new Date()) || !account.twoFactorEnabled || !account.twoFactorSecret) throw new AppError(403, "FORBIDDEN", "A current password and enabled two-step verification are required.");
  if (!await CryptoUtils.verifyPassword(account.passwordHash, password)) throw new AppError(403, "INVALID_CREDENTIALS", "Current password or authenticator code is incorrect.");
  const result = await twoFactorAuth.verifyLogin(ownerId, code, true, account.twoFactorSecret);
  if (!result.valid || result.isBackupCode) throw new AppError(403, "INVALID_CREDENTIALS", "Current password or authenticator code is incorrect.");
  return { sessionId, passwordHash: account.passwordHash, twoFactorSecret: account.twoFactorSecret };
}
