import { createHash } from 'node:crypto';

const greetings = [
  'May your Christmas be full of good company.',
  'Wishing you a peaceful Christmas and a bright new year.',
  'Here’s to the people who made this year brighter.',
  'Merry Christmas! May the little moments be the best ones.',
  'Here’s to warm homes, full tables, and good memories.',
  'Wishing you a Christmas with more laughter than plans.',
  'May your Christmas bring a little rest and a lot of joy.',
  'Sending Christmas cheer to you and the people you love.',
  'Here’s to old traditions and new memories. Merry Christmas!',
  'However you’re celebrating, may Christmas feel like home.',
  'Wishing you good food, good music, and great company.',
  'Merry Christmas! I hope today gives you something to smile about.',
  'Here’s to a slower morning and a brighter evening.',
  'May kindness find its way to you this Christmas.',
  'Merry Christmas to everyone making the season their own.',
  'Wishing you a day filled with the people and things you love.',
] as const;

/** Stable selection, not a security decision or shared browser state. */
export function christmasGreeting(userId: string, eventId: string, startsAt: string) {
  const bucket = createHash('sha256').update(JSON.stringify([userId, eventId, startsAt])).digest().readUInt32BE(0);
  return greetings[bucket % greetings.length];
}

export const christmasTag = '#Christmas';
export function hasChristmasTag(text: string | null | undefined) {
  return /(^|[^\p{L}\p{N}_#])#christmas(?![\p{L}\p{N}_])/iu.test(text ?? '');
}
