export function parseBooleanPreference(raw: string | null): boolean | null {
  return raw === 'true' ? true : raw === 'false' ? false : null;
}
export function parseChoicePreference<T extends string>(raw: string | null, choices: readonly T[], fallback: T): T {
  return choices.find(choice => choice === raw) ?? fallback;
}
