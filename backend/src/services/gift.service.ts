import { assertNewMonetizationAllowed } from '../config/monetization-launch.config';
import { prisma } from '../prisma';
import { walletService } from './wallet.service';
import { notificationService } from './notification.service';
import { emitSocialEvent, emitSocialEventToRoom, emitSocialEventToUser } from './social-events.service';
import type { GiftTransaction, Wallet } from '@prisma/client';
import { assertDisposableGiftFundingIntegration, type GiftFundingTransactionPort } from './funding-gift-transaction.port';
import { calculateCreatorEarningsCents, calculateGiftRecipientCoins, creatorEarningsCentsToUsd } from '../config/wallet.config';

export type GiftCatalogInput = {
  slug?: string;
  name?: string;
  price?: number;
  icon?: string | null;
  image?: string | null;
  emoji?: string | null;
  category?: string;
  subcategory?: string | null;
  description?: string | null;
  animationUrl?: string | null;
  animationType?: string;
  thumbnailUrl?: string | null;
  glowColor?: string | null;
  particleColor?: string | null;
  soundEffect?: string | null;
  isActive?: boolean;
  isFeatured?: boolean;
  isTrending?: boolean;
  isPopular?: boolean;
  isLimited?: boolean;
  isLegendary?: boolean;
  expiresAt?: Date | null;
  sortOrder?: number;
  comboEnabled?: boolean;
  comboMultiplier?: number;
  animationDuration?: number;
  artworkType?: string;
  rarity?: string;
  tier?: string;
  impactLevel?: number;
  effectProfile?: string;
  previewAssetUrl?: string | null;
};

async function getUserDisplayInfo(userId: string) {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, username: true, fullName: true, avatar: true },
  });
  if (!user) return { id: userId, username: "unknown", displayName: "Unknown User", avatar: null };
  return {
    id: user.id,
    username: user.username,
    displayName: user.fullName || user.username,
    avatar: user.avatar,
  };
}

function formatUserLabel(user: { username: string; displayName: string }): string {
  if (user.displayName && user.displayName !== user.username) {
    return `${user.displayName} (@${user.username})`;
  }
  return `@${user.username}`;
}

/**
 * Canonical realtime gift-event payload. The GiftTransaction + message are
 * persisted independently — this object only drives the animated
 * overlay and is deliberately rich (artwork slug, tier/rarity, impact, glow,
 * particles, animation asset/duration) so every viewer renders the exact gift
 * artwork with its gift-specific effects. One shape is shared by the stream
 * room, the receiver's user room and the sender's user room.
 */
function buildGiftRealtimeEvent(
  gift: {
    id: string;
    slug?: string | null;
    name?: string | null;
    thumbnailUrl?: string | null;
    animationUrl?: string | null;
    animationType?: string | null;
    glowColor?: string | null;
    particleColor?: string | null;
    animationDuration?: number | null;
    isLegendary?: boolean | null;
  },
  transaction: GiftTransaction,
  senderInfo: { id: string; username: string },
  options: { quantity?: number; isAnon?: boolean; isSuper?: boolean },
  streamId?: string,
) {
  // Keep realtime payloads compatible with deployments whose generated Prisma
  // client is regenerated separately from the application build.
  const premium = gift as typeof gift & {
    artworkType?: string | null;
    rarity?: string | null;
    tier?: string | null;
    impactLevel?: number | null;
    effectProfile?: string | null;
  };
  const now = new Date().toISOString();
  return {
    id: transaction.id,
    streamId: streamId || transaction.streamId || null,
    senderId: senderInfo.id,
    senderName: options.isAnon ? 'Anonymous' : senderInfo.username,
    receiverId: transaction.receiverId,
    giftId: gift.id,
    giftSlug: gift.slug || null,
    giftName: gift.name || 'a gift',
    amount: transaction.amount,
    quantity: transaction.quantity || Math.max(1, Math.trunc(options.quantity || 1)),
    comboCount: 1,
    isAnon: Boolean(options.isAnon),
    isSuper: Boolean(options.isSuper),
    isLegendary: Boolean(gift.isLegendary),
    artworkType: premium.artworkType || null,
    rarity: premium.rarity || null,
    tier: premium.tier || null,
    impactLevel: premium.impactLevel ?? null,
    effectProfile: premium.effectProfile || null,
    thumbnailUrl: gift.thumbnailUrl,
    animationUrl: gift.animationUrl,
    animationType: gift.animationType,
    glowColor: gift.glowColor,
    particleColor: gift.particleColor,
    animationDuration: gift.animationDuration,
    createdAt: transaction.createdAt instanceof Date ? transaction.createdAt.toISOString() : now,
    timestamp: now,
  };
}

export class GiftService {
  // Production continues to instantiate GiftService without a funding port.
  constructor(private readonly fundingPort?: GiftFundingTransactionPort) {
    if (fundingPort) assertDisposableGiftFundingIntegration();
  }

  // Catalog provisioning is migration-owned. Reading gifts must never reactivate or reseed them.

  private announceCatalogChange(action: 'created' | 'updated' | 'deleted', giftId: string) {
    emitSocialEvent('gift:catalog-updated', { action, giftId, updatedAt: new Date().toISOString() });
  }

  async listGifts(search?: string, category?: string) {
    return prisma.gift.findMany({
      where: {
        isActive: true,
        retiredAt: null,
        ...(search ? { OR: [{ name: { contains: search } }, { slug: { contains: search } }, { description: { contains: search } }] } : {}),
        ...(category && category !== 'all' ? { category } : {}),
      },
      orderBy: { sortOrder: 'asc' },
    });
  }

  async listAllGifts() {
    return prisma.gift.findMany({ orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] });
  }

  async createGift(input: GiftCatalogInput & { slug: string; name: string; price: number }) {
    const gift = await prisma.gift.create({ data: input });
    this.announceCatalogChange('created', gift.id);
    return gift;
  }

  async updateGift(giftId: string, input: GiftCatalogInput) {
    const existing = await prisma.gift.findUnique({ where: { id: giftId }, select: { retiredAt: true } });
    if (!existing) throw new Error('Gift not found');
    if (existing.retiredAt) throw new Error('Retired gifts are historical records and cannot be modified');
    const gift = await prisma.gift.update({ where: { id: giftId, retiredAt: null }, data: input });
    this.announceCatalogChange('updated', gift.id);
    return gift;
  }

  async toggleGift(giftId: string) {
    const current = await prisma.gift.findUnique({ where: { id: giftId }, select: { isActive: true } });
    if (!current) throw new Error('Gift not found');
    return this.updateGift(giftId, { isActive: !current.isActive });
  }

  async deleteGift(giftId: string) {
    const result = await prisma.$transaction(async (tx) => {
      const gift = await tx.gift.findUnique({ where: { id: giftId } });
      if (!gift) throw new Error('Gift not found');
      // All six relations are checked atomically; restrictive FKs also protect
      // against concurrent history/reward creation and direct SQL deletion.
      const removed = await tx.gift.deleteMany({
        where: {
          id: giftId,
          transactions: { none: {} },
          liveGiftEvents: { none: {} },
          eventGifts: { none: {} },
          combos: { none: {} },
          followerRewardCampaigns: { none: {} },
          followerRewardClaims: { none: {} },
        },
      });
      if (removed.count === 1) return { gift, deleted: true, archived: false };
      const archived = await tx.gift.update({
        where: { id: giftId },
        data: { isActive: false, retiredAt: gift.retiredAt ?? new Date() },
      });
      return { gift: archived, deleted: false, archived: true };
    });
    this.announceCatalogChange('deleted', giftId);
    return result;
  }

  async validateWallet(userId: string, amount: number) {
    const wallet = await walletService.ensureWallet(userId);
    const availableBalance = Math.max(0, wallet.coinBalance - wallet.lockedCoins);
    return {
      valid: !wallet.isFrozen && availableBalance >= amount,
      balance: wallet.coinBalance,
      availableBalance,
      required: amount,
      shortfall: Math.max(0, amount - availableBalance),
      isFrozen: wallet.isFrozen,
    };
  }

  async sendGift(senderId: string, receiverId: string, giftId: string, streamId?: string, options: { quantity?: number; message?: string; isAnon?: boolean; isSuper?: boolean; requestId?: string; videoId?: string; expectedPrice?: number; requireExpectedPrice?: boolean } = {}) {
    const quantity = options.quantity === undefined ? 1 : options.quantity;
    if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > 99) {
      throw new Error('quantity must be an integer between 1 and 99');
    }
    const message = typeof options.message === 'string' ? options.message.trim().slice(0, 280) || null : null;
    const isAnon = Boolean(options.isAnon);

    // Check idempotency before catalog availability: retries of a committed send
    // must resolve to the original transaction even if the gift was archived.
    if (options.requestId) {
      const existing = await prisma.giftTransaction.findUnique({ where: { requestId: options.requestId } });
      if (existing) {
        const sameRequest =
          existing.senderId === senderId &&
          existing.receiverId === receiverId &&
          existing.giftId === giftId &&
          (existing.streamId || undefined) === streamId &&
          (existing.videoId || undefined) === options.videoId &&
          (existing.quantity || 1) === quantity &&
          (existing.message || null) === message &&
          Boolean(existing.isAnon) === isAnon;
        if (!sameRequest) throw new Error('Gift request key is already in use');

        const gift = await prisma.gift.findUnique({ where: { id: giftId } });
        if (!gift) throw new Error('Gift not found');
        const currentWallet = await walletService.ensureWallet(senderId);
        return {
          transaction: existing,
          remainingBalance: currentWallet.coinBalance,
          amount: existing.amount,
          coins: existing.amount,
          quantity: existing.quantity,
          gift,
          replayed: true,
        };
      }
    }

    assertNewMonetizationAllowed();
    const gift = await prisma.gift.findUnique({ where: { id: giftId } });
    if (!gift) throw new Error('Gift not found');
    if (!gift.isActive || gift.retiredAt) throw new Error('This gift is no longer available');
    if ((options.requireExpectedPrice || options.expectedPrice !== undefined) && (!Number.isSafeInteger(options.expectedPrice) || options.expectedPrice !== gift.price)) {
      throw new Error('Gift price has changed. Refresh the gift catalog and confirm the new price.');
    }

    if (senderId === receiverId) {
      throw new Error('Cannot send a gift to yourself');
    }

    if (options.videoId) {
      const reel = await prisma.video.findUnique({
        where: { id: options.videoId, publishStatus: "PUBLISHED", moderationRemovedAt: null },
        select: { creatorId: true },
      });
      if (!reel) throw new Error("Reel not found or unavailable");
      if (reel.creatorId !== receiverId) throw new Error("Invalid Reel gift recipient");
    }

    if (streamId) {
      const stream = await prisma.liveStream.findUnique({
        where: { id: streamId },
        select: { hostId: true, active: true, status: true, allowGifts: true },
      });
      if (!stream?.active || stream.status !== 'LIVE') throw new Error('Stream is not live');
      if (!stream.allowGifts) throw new Error('Gifts are disabled for this stream');
      if (stream.hostId !== receiverId) throw new Error('Invalid gift recipient');
    }

    // Ensure both wallets exist
    const senderWallet = await walletService.ensureWallet(senderId);
    const receiverWallet = await walletService.ensureWallet(receiverId);

    if (senderWallet.isFrozen) {
      throw new Error('Your wallet is frozen. Contact support.');
    }
    if (receiverWallet.isFrozen) {
      throw new Error("Recipient's wallet is frozen.");
    }

    const totalCost = gift.price * quantity;

    // Check balance
    const availableBalance = Math.max(0, senderWallet.coinBalance - senderWallet.lockedCoins);
    if (availableBalance < totalCost) {
      throw new Error(
        `Insufficient coins. You have ${availableBalance.toLocaleString()} available but need ${totalCost.toLocaleString()}.`
      );
    }

    // Resolve user display info for descriptions
    const [senderInfo, receiverInfo] = await Promise.all([
      getUserDisplayInfo(senderId),
      getUserDisplayInfo(receiverId),
    ]);
    const senderLabel = formatUserLabel(senderInfo);
    const receiverLabel = formatUserLabel(receiverInfo);

    // Gifts auto-convert to spendable VANTA Coins. The server is the only
    // authority for this 70% share and always rounds down to whole coins.
    const recipientCoins = calculateGiftRecipientCoins(totalCost);
    const platformCoins = totalCost - recipientCoins;
    // Cash earnings use the explicit 2-cent-per-3-eligible-coins rule. This is
    // independent of the spendable-coin share and must not apply the 70% split again.
    const maximumEarningsCents = calculateCreatorEarningsCents(totalCost);

    // Execute gift atomically
    let result: { transaction: GiftTransaction; updatedSender: Wallet; updatedReceiver: Wallet };
    try {
      result = await prisma.$transaction(async (tx) => {
        // Compare-and-swap against the balance read inside this transaction so
        // concurrent sends cannot spend the same coins or consume locked coins.
        const currentSender = await tx.wallet.findUniqueOrThrow({ where: { userId: senderId } });
        if (currentSender.isFrozen || currentSender.coinBalance - currentSender.lockedCoins < totalCost) {
          throw new Error('Insufficient available coins');
        }
        // The existing production path stays unchanged. The injected test
        // port writes funding movements using this very Prisma transaction.
        // Allocate the real GiftTransaction ID before funding so its ledger
        // event cannot become detached from the gift or wallet movements.
        const giftData = {
          requestId: options.requestId,
          senderId,
          receiverId,
          giftId,
          streamId,
          videoId: options.videoId,
          amount: totalCost,
          quantity,
          message,
          isAnon: Boolean(options.isAnon),
        };
        let fundedTransaction: GiftTransaction | undefined;
        let creatorEarningsCents = maximumEarningsCents;
        if (this.fundingPort) {
          assertDisposableGiftFundingIntegration();
          const currentReceiver = await tx.wallet.findUniqueOrThrow({ where: { userId: receiverId } });
          if (currentReceiver.isFrozen) throw new Error("Recipient's wallet is frozen.");
          fundedTransaction = await tx.giftTransaction.create({ data: giftData });
          const planned = await this.fundingPort.apply(tx, {
            giftTransactionId: fundedTransaction.id,
            senderId, receiverId, costCoins: totalCost,
            senderBalanceBefore: currentSender.coinBalance,
            receiverBalanceBefore: currentReceiver.coinBalance,
          });
          if (planned.receivedCoins !== recipientCoins || !Number.isSafeInteger(planned.earningsCents) ||
              planned.earningsCents < 0 || planned.earningsCents > maximumEarningsCents) {
            throw new Error('Invalid funded gift decision');
          }
          creatorEarningsCents = planned.earningsCents;
        }
        const creatorEarningsUsd = creatorEarningsCentsToUsd(creatorEarningsCents);
        const deduction = await tx.wallet.updateMany({
          where: {
            id: currentSender.id,
            isFrozen: false,
            coinBalance: currentSender.coinBalance,
            lockedCoins: currentSender.lockedCoins,
          },
          data: {
            coinBalance: { decrement: totalCost },
            totalCoinsSent: { increment: totalCost },
            totalGiftsSent: { increment: quantity },
          },
        });
        if (deduction.count !== 1) {
          throw new Error('Insufficient coins');
        }
        const updatedSender = await tx.wallet.findUniqueOrThrow({ where: { userId: senderId } });

      // Auto-convert the gift into spendable coins for the receiver.
      const updatedReceiver = await tx.wallet.update({
        where: { userId: receiverId },
        data: {
          coinBalance: { increment: recipientCoins },
          totalCoinsReceived: { increment: recipientCoins },
          earningsBalance: { increment: creatorEarningsUsd },
          lifetimeEarnings: { increment: creatorEarningsUsd },
          totalGiftsReceived: { increment: quantity },
        },
      });

      // Record the normal gift transaction; funded testing already created it.
      const transaction = fundedTransaction ?? await tx.giftTransaction.create({ data: giftData });

      if (streamId) {
        await tx.liveGiftEvent.create({
          data: {
            streamId,
            senderId,
            receiverId,
            giftId,
            giftName: gift.name,
            giftEmoji: gift.emoji,
            amount: totalCost,
            comboCount: quantity,
            isAnon: Boolean(options.isAnon),
            senderName: options.isAnon ? null : senderInfo.username,
          },
        });
        await tx.liveStream.update({
          where: { id: streamId },
          data: { gifts: { increment: totalCost } },
        });
      }

      const analyticsDate = new Date();
      analyticsDate.setUTCHours(0, 0, 0, 0);
      await tx.creatorDailyAnalytics.upsert({
        where: { creatorId_date: { creatorId: receiverId, date: analyticsDate } },
        create: { creatorId: receiverId, date: analyticsDate, giftRevenue: creatorEarningsUsd, totalEarnings: creatorEarningsUsd },
        update: { giftRevenue: { increment: creatorEarningsUsd }, totalEarnings: { increment: creatorEarningsUsd } },
      });
      await tx.analyticsEvent.create({
        data: {
          eventType: 'GIFT_SENT',
          userId: senderId,
          targetType: streamId ? 'LIVE_STREAM' : 'CREATOR',
          targetId: streamId || receiverId,
          value: totalCost,
          metadata: JSON.stringify({ receiverId, giftId, quantity, recipientCoins, platformCoins, creatorEarningsCents, creatorEarningsUsd, earningsRule: '2 cents per 3 eligible gift coins; floor incomplete groups per transaction', autoConverted: true, isAnon: Boolean(options.isAnon) }),
        },
      });

      // Record wallet transaction for sender (outgoing - GIFT_SENT)
      await tx.walletTransaction.create({
        data: {
          walletId: senderWallet.id,
          userId: senderId,
          type: 'GIFT_SENT',
          amount: totalCost,
          fee: 0,
          balance: updatedSender.coinBalance,
          status: 'COMPLETED',
          description: `Sent ${gift.name} gift to ${receiverLabel}`,
          reference: transaction.id,
          metadata: JSON.stringify({ giftId: gift.id, giftName: gift.name, receiverId, amount: totalCost, quantity, message, isAnon: Boolean(options.isAnon) }),
        },
      });

      // Record wallet transaction for receiver (incoming - GIFT_RECEIVED)
      await tx.walletTransaction.create({
        data: {
          walletId: updatedReceiver.id,
          userId: receiverId,
          type: 'GIFT_RECEIVED',
          amount: recipientCoins,
          fee: platformCoins,
          balance: updatedReceiver.coinBalance,
          status: 'COMPLETED',
          description: `Received ${gift.name}; automatically converted to ${recipientCoins} VANTA Coins`,
          reference: transaction.id,
          metadata: JSON.stringify({ giftId: gift.id, giftName: gift.name, senderId, giftCoinValue: totalCost, recipientCoins, platformCoins, creatorEarningsCents, creatorEarningsUsd, earningsRule: '2 cents per 3 eligible gift coins; floor incomplete groups per transaction', autoConverted: true, quantity, message, isAnon: Boolean(options.isAnon) }),
        },
      });

        await tx.walletTransaction.create({
          data: {
            walletId: updatedReceiver.id,
            userId: receiverId,
            type: "CREATOR_EARNING",
            currency: "USD",
            amount: creatorEarningsUsd,
            fee: 0,
            balanceBefore: updatedReceiver.earningsBalance - creatorEarningsUsd,
            balance: updatedReceiver.earningsBalance,
            status: "COMPLETED",
            description: "Creator earnings from gifts",
            reference: transaction.id,
            metadata: JSON.stringify({
              source: "GIFT",
              senderId,
              senderUsername: senderInfo.username,
              totalCost,
              creatorEarningsCents,
              rule: "0.02 USD per 3 eligible gift coins",
            }),
          },
        });

        return { transaction, updatedSender, updatedReceiver };
      });
    } catch (error) {
      // Two concurrent requests can both miss the preflight lookup. The unique
      // request key makes one transaction win; replay the committed winner
      // without charging or emitting a second gift event.
      const prismaError = error as { code?: string };
      if (options.requestId && prismaError.code === 'P2002') {
        const existing = await prisma.giftTransaction.findUnique({ where: { requestId: options.requestId } });
        if (
          existing &&
          existing.senderId === senderId &&
          existing.receiverId === receiverId &&
          existing.giftId === giftId &&
          (existing.streamId || undefined) === streamId &&
          (existing.videoId || undefined) === options.videoId &&
          (existing.quantity || 1) === quantity &&
          (existing.message || null) === message &&
          Boolean(existing.isAnon) === isAnon
        ) {
          const currentWallet = await walletService.ensureWallet(senderId);
          return {
            transaction: existing,
            remainingBalance: currentWallet.coinBalance,
            amount: existing.amount,
            coins: existing.amount,
            quantity: existing.quantity,
            gift,
            replayed: true,
          };
        }
      }
      throw error;
    }

    // A notification delivery failure must not turn a committed transfer into
    // an API error. Socket delivery and preferences are handled by the service.
    await Promise.allSettled([
      notificationService.createNotification(
        receiverId,
        'gift',
        'Gift received',
        `${options.isAnon ? 'Someone' : senderInfo.username} sent you a ${gift.name}.`,
        { actorId: options.isAnon ? undefined : senderId, transactionId: result.transaction.id, giftId, senderId, streamId, amount: totalCost, quantity, isAnon: Boolean(options.isAnon), entityType: "giftTransaction", entityId: result.transaction.id, referenceKey: `gift-received:${result.transaction.id}` },
      ),
      notificationService.createNotification(
        senderId,
        'gift',
        'Gift sent',
        `You successfully sent a ${gift.name}.`,
        { transactionId: result.transaction.id, giftId, receiverId, streamId, amount: totalCost, quantity, entityType: "giftTransaction", entityId: result.transaction.id, referenceKey: `gift-sent:${result.transaction.id}` },
      ),
    ]);
    emitSocialEventToUser(senderId, 'social:wallet-updated', { coinBalance: result.updatedSender.coinBalance, transaction: result.transaction });
    emitSocialEventToUser(receiverId, 'social:wallet-updated', { coinBalance: result.updatedReceiver.coinBalance, recipientCoins, autoConverted: true, transaction: result.transaction });
    // Real-time animated overlay delivery. The transaction/message above is
    // persisted independently; this ephemeral `gift_received` broadcast makes
    // the ENTIRE app react: the stream room (live viewers), the recipient's
    // personal room (they see the overlay on whatever page they happen to be
    // on) and the sender's own room (they see the confirmation overlay too).
    const giftRealtimeEvent = buildGiftRealtimeEvent(
      gift,
      result.transaction,
      senderInfo,
      { quantity, isAnon: Boolean(options.isAnon), isSuper: options.isSuper },
      streamId,
    );
    const giftRooms = [`user_${receiverId}`, `user_${senderId}`];
    if (streamId) giftRooms.push(`stream_${streamId}`);
    emitSocialEventToRoom(giftRooms, 'gift_received', giftRealtimeEvent);

    return {
      transaction: result.transaction,
      giftEvent: giftRealtimeEvent,
      remainingBalance: result.updatedSender.coinBalance,
      amount: totalCost,
      coins: totalCost,
      quantity,
      recipientCoins,
      platformCoins,
      autoConverted: true,
      sender: senderInfo,
      gift,
    };
  }

  async getGiftHistory(userId: string, limit = 50) {
    const transactions = await prisma.giftTransaction.findMany({
      where: {
        OR: [{ senderId: userId }, { receiverId: userId }],
      },
      include: {
        sender: { select: { id: true, username: true, fullName: true, avatar: true } },
        receiver: { select: { id: true, username: true, fullName: true, avatar: true } },
        gift: true,
      },
      orderBy: { createdAt: 'desc' },
      take: limit,
    });

    return transactions.map((tx) => ({
      ...tx,
      sender: tx.isAnon && tx.receiverId === userId ? null : tx.sender,
      isIncoming: tx.receiverId === userId,
      isOutgoing: tx.senderId === userId,
    }));
  }
}

export const giftService = new GiftService();