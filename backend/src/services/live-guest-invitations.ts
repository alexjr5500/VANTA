import { randomUUID } from 'node:crypto';
type Invitation = { id: string; streamId: string; hostId: string; viewerId: string; expiresAt: number };
export class GuestInvitations {
  private offers = new Map<string, Invitation>();
  issue(streamId: string, hostId: string, viewerId: string, now = Date.now()): Invitation {
    this.prune(now);
    for (const offer of this.offers.values()) if (offer.streamId === streamId && offer.viewerId === viewerId) return offer;
    if (this.offers.size >= 10_000) throw new Error('Invitation capacity reached');
    const offer = { id: randomUUID(), streamId, hostId, viewerId, expiresAt: now + 60_000 };
    this.offers.set(offer.id, offer);
    return offer;
  }
  consume(id: string, streamId: string, viewerId: string, now = Date.now()): Invitation {
    this.prune(now);
    const offer = this.offers.get(id);
    if (!offer || offer.viewerId !== viewerId || offer.streamId !== streamId) throw new Error('Invitation expired or unavailable');
    this.offers.delete(id);
    return offer;
  }
  prune(now = Date.now()) {
    for (const [id, offer] of this.offers) if (offer.expiresAt <= now) this.offers.delete(id);
  }
}
