/** Wait for BOTH acquisition branches even when one fails. A sibling that
 * finishes late must never outlive its room. */
export async function settleMediaPair<A, B>(a: Promise<A>, b: Promise<B>): Promise<[A, B]> {
  const [first, second] = await Promise.allSettled([a, b]);
  if (first.status === 'rejected') throw first.reason;
  if (second.status === 'rejected') throw second.reason;
  return [first.value, second.value];
}

/** A room may gain tracks after its first disconnect resolves. Stop those
 * tracks too, without mutating a replacement room or its UI state. */
export function stopRoomTracks(room: { localParticipant: { trackPublications: Map<unknown, { track?: { stop(): void } }> } }) {
  for (const publication of room.localParticipant.trackPublications.values()) {
    try { publication.track?.stop(); } catch { /* continue releasing other tracks */ }
  }
}
