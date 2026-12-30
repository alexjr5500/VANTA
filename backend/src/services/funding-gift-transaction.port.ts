import type { Prisma } from '@prisma/client';

/** Internal transaction seam for disposable funding integration tests.
 * No HTTP/socket option, config flag, or production factory enables this port.
 */
export type GiftFundingInput = Readonly<{
  giftTransactionId: string;
  senderId: string;
  receiverId: string;
  costCoins: number;
  senderBalanceBefore: number;
  receiverBalanceBefore: number;
}>;
export interface GiftFundingTransactionPort {
  apply(tx: Prisma.TransactionClient, input: GiftFundingInput): Promise<{
    receivedCoins: number;
    earningsCents: number;
  }>;
}

/** A funding adapter can only be injected for disposable PostgreSQL CI.
 * Never use this guard as a production rollout control.
 */
export function assertDisposableGiftFundingIntegration() {
  const url = process.env.VANTA_CI_FINANCE_DATABASE_URL;
  if (!url || process.env.DATABASE_URL !== url || process.env.NODE_ENV !== 'test' || process.env.GITHUB_ACTIONS !== 'true') {
    throw new Error('Gift funding adapter requires the disposable finance CI database');
  }
  const parsed = new URL(url);
  if (parsed.hostname !== '127.0.0.1' || parsed.pathname !== '/vanta_live_ci') {
    throw new Error('Gift funding adapter requires the disposable finance CI database');
  }
}
