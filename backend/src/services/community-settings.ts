/** Shared settings for group/channel engagement, stored in the existing
 * Conversation permissions JSON so no production schema migration is needed. */
// Append only: persisted reaction_N keys depend on stable indices.
export const COMMUNITY_REACTIONS = ["❤️","😂","🔥","👏","👍","👎","🥰","🎉","😍","🤩","😱","😢","😡","💯","🤔","🙏","⚡","💎","🚀","🏆","👀","💔","🤣","🫶","🤝","💪","😭","😎","🤯","🫡","🕊️","🤗"] as const;
const REACTION_KEYS = COMMUNITY_REACTIONS.map((_, index) => `reaction_${index}`);

export function readCommunitySettings(raw: string | null | undefined): Record<string, unknown> {
  try {
    const parsed = JSON.parse(raw || "{}");
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch { return {}; }
}

export function allowedCommunityReactions(raw: string | null | undefined): string[] {
  const settings = readCommunitySettings(raw);
  const restricted = REACTION_KEYS.slice(0, 5).some(key => settings[key] === false);
  return settings.reactionsEnabled === false ? [] : COMMUNITY_REACTIONS.filter((_, index) =>
    typeof settings[REACTION_KEYS[index]] === "boolean" ? settings[REACTION_KEYS[index]] === true : index < 5 || !restricted);
}

export function channelReactionLimit(raw: string | null | undefined): number {
  const value = readCommunitySettings(raw).maxReactionsPerPost;
  return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= COMMUNITY_REACTIONS.length ? value : COMMUNITY_REACTIONS.length;
}

// Count distinct reaction types after replacing this user's existing reaction.
export function withinReactionLimit(reactions: {userId: string; reaction: string}[], userId: string, reaction: string, limit: number): boolean {
  const types = new Set(reactions.map(item => item.reaction));
  if (types.has(reaction)) return true;
  const remaining = new Set(reactions.filter(item => item.userId !== userId).map(item => item.reaction));
  return remaining.size < limit;
}

export function mergeCommunitySettings(raw: string | null | undefined, input: Record<string, unknown>, allowedPermissions: string[], now = new Date()): string {
  const next = readCommunitySettings(raw);
  for (const key of [...allowedPermissions, "reactionsEnabled", ...REACTION_KEYS]) {
    if (typeof input[key] === "boolean") next[key] = input[key];
  }
  if (allowedPermissions.includes("postMessages") && typeof input.channelCommentsEnabled === "boolean") next.channelCommentsEnabled = input.channelCommentsEnabled;
  if (allowedPermissions.includes("postMessages") && typeof input.maxReactionsPerPost === "number" &&
      Number.isInteger(input.maxReactionsPerPost) && input.maxReactionsPerPost >= 1 && input.maxReactionsPerPost <= COMMUNITY_REACTIONS.length) {
    next.maxReactionsPerPost = input.maxReactionsPerPost;
  }
  if (typeof input.welcomeMessage === "string") {
    const message = input.welcomeMessage.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "").trim().slice(0, 500);
    if (message !== next.welcomeMessage) {
      next.welcomeMessage = message;
      // Editing an active greeting does not reclassify already eligible members.
      if (!message || typeof next.welcomeEnabledAt !== "string" || !next.welcomeEnabledAt) next.welcomeEnabledAt = message ? now.toISOString() : null;
    }
  }
  return JSON.stringify(next);
}

export function memberWelcome(raw: string | null | undefined, participant: { id?: string; role?: string; createdAt?: Date | string } | undefined) {
  const settings = readCommunitySettings(raw);
  const text = typeof settings.welcomeMessage === "string" ? settings.welcomeMessage.trim().slice(0, 500) : "";
  const enabledAt = typeof settings.welcomeEnabledAt === "string" ? Date.parse(settings.welcomeEnabledAt) : NaN;
  const joinedAt = participant?.createdAt ? new Date(participant.createdAt).getTime() : NaN;
  if (!text || !participant?.id || participant.role === "OWNER" || !Number.isFinite(enabledAt) || !Number.isFinite(joinedAt) || joinedAt < enabledAt) return null;
  return { text, membershipId: participant.id };
}
