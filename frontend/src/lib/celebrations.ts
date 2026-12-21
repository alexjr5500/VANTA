export const celebrationPresets = {
  christmas: { title: 'Christmas', greeting: 'Merry Christmas! Wishing you peace and joy.', icon: '🎄', decoration: '❄️' },
  ramadan: { title: 'Ramadan', greeting: 'Ramadan Mubarak. Wishing you a peaceful and blessed month.', icon: '🌙', decoration: '✨' },
  eid: { title: 'Eid', greeting: 'Eid Mubarak! Wishing you and your loved ones joy.', icon: '🌙', decoration: '⭐' },
  'lunar-new-year': { title: 'Lunar New Year', greeting: 'Happy Lunar New Year! Wishing you health and prosperity.', icon: '🏮', decoration: '✨' },
  halloween: { title: 'Halloween', greeting: 'Happy Halloween! Enjoy a little spooky fun.', icon: '🎃', decoration: '👻' },
  valentines: { title: "Valentine’s Day", greeting: 'Happy Valentine’s Day! Share a little kindness today.', icon: '💝', decoration: '💕' },
  diwali: { title: 'Diwali', greeting: 'Happy Diwali! Wishing you light and happiness.', icon: '🪔', decoration: '✨' },
  'new-year': { title: 'New Year', greeting: 'Happy New Year! Here’s to new beginnings.', icon: '🎆', decoration: '🎉' },
  easter: { title: 'Easter', greeting: 'Happy Easter! Wishing you a joyful celebration.', icon: '🌷', decoration: '🐣' },
  other: { title: 'Other celebration', greeting: 'Wishing you a wonderful celebration!', icon: '🎉', decoration: '✨' },
} as const;
export type CelebrationKind = keyof typeof celebrationPresets;
export interface Celebration {
  id: string;
  kind: CelebrationKind;
  title: string;
  greeting: string;
  startsAt: string;
  endsAt: string;
  countries: string[];
  enabled: boolean;
}
export interface CelebrationConfig { revision: number; enabled: boolean; celebrations: Celebration[] }
export type ActiveCelebration = Pick<Celebration, 'id' | 'kind' | 'title' | 'greeting' | 'endsAt'> & { postGreeting?: string };
export function isCelebrationKind(value: unknown): value is CelebrationKind {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(celebrationPresets, value);
}

export const celebrationHubHref = (eventId: string) => '/discover/celebration/' + encodeURIComponent(eventId);
export const christmasPostText = (greeting: string) => greeting + '\n\n#Christmas';
