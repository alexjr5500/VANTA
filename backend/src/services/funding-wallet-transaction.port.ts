import type { Prisma } from '@prisma/client';
import { assertDisposableGiftFundingIntegration } from './funding-gift-transaction.port';

/** Internal, disposable CI seam only. No registered production adapter. */
export type TransferFundingInput = Readonly<{
  transferId: string; senderId: string; receiverId: string;
  coins: number; feeCoins: number; senderBalanceBefore: number; receiverBalanceBefore: number;
}>;
export type WithdrawalFundingInput = Readonly<{
  withdrawalId: string; ownerId: string; grossCents: number;
}>;
export interface WalletFundingTransactionPort {
  applyTransfer(tx: Prisma.TransactionClient, input: TransferFundingInput): Promise<{ receivedCoins: number; feeCoins: number }>;
  reserveWithdrawal(tx: Prisma.TransactionClient, input: WithdrawalFundingInput & { balanceBeforeCents: number }): Promise<void>;
  fencePayout(tx: Prisma.TransactionClient, input: WithdrawalFundingInput): Promise<void>;
  releaseWithdrawal(tx: Prisma.TransactionClient, input: WithdrawalFundingInput): Promise<void>;
}
export function assertDisposableWalletFundingIntegration() {
  assertDisposableGiftFundingIntegration();
}

/** Legacy wallet Float values are checked rather than silently rounded. */
export function fundingBalanceCents(value: number): number {
  const cents = Math.round(value * 100);
  if (!Number.isFinite(value) || value < 0 || !Number.isSafeInteger(cents) || Number(value.toFixed(2)) !== value) {
    throw new Error('Wallet funding balance is not an exact nonnegative cent amount');
  }
  return cents;
}
