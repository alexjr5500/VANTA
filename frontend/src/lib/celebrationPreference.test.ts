import { describe, expect, it, vi } from 'vitest';
import { readCelebrationPreference, writeCelebrationPreference } from '../components/celebrations/celebrationPreference';

vi.mock('@/context/AuthContext', () => ({ useAuth: () => ({ user: null, token: null }) }));

function memoryStorage() {
  const entries = new Map<string, string>();
  return {
    getItem: vi.fn((key: string) => entries.get(key) ?? null),
    setItem: vi.fn((key: string, value: string) => { entries.set(key, value); }),
  };
}

const accountA = 'vanta_celebrations_v1:account-a';
const accountB = 'vanta_celebrations_v1:account-b';

describe('seasonal celebrations preference', () => {
  it('defaults to on for a signed-in account with no stored choice', () => {
    const storage = memoryStorage();
    expect(readCelebrationPreference(storage, accountA)).toBe(true);
    expect(storage.setItem).not.toHaveBeenCalled();
  });

  it('persists explicit opt-out and retains it on subsequent reads', () => {
    const storage = memoryStorage();
    writeCelebrationPreference(storage, accountA, false);
    expect(storage.getItem(accountA)).toBe('off');
    expect(readCelebrationPreference(storage, accountA)).toBe(false);
    expect(readCelebrationPreference(storage, accountA)).toBe(false);
  });

  it('honors existing on and allows re-enabling after opting out', () => {
    const storage = memoryStorage();
    writeCelebrationPreference(storage, accountA, true);
    expect(readCelebrationPreference(storage, accountA)).toBe(true);
    writeCelebrationPreference(storage, accountA, false);
    expect(readCelebrationPreference(storage, accountA)).toBe(false);
    writeCelebrationPreference(storage, accountA, true);
    expect(storage.getItem(accountA)).toBe('on');
    expect(readCelebrationPreference(storage, accountA)).toBe(true);
  });

  it('does not leak one account’s opt-out into another account or guests', () => {
    const storage = memoryStorage();
    writeCelebrationPreference(storage, accountA, false);
    expect(readCelebrationPreference(storage, accountB)).toBe(true);
    expect(readCelebrationPreference(storage, accountA)).toBe(false);
    storage.getItem.mockClear();
    expect(readCelebrationPreference(storage, null)).toBe(false);
    expect(storage.getItem).not.toHaveBeenCalled();
  });

  it('fails closed for unsupported stored values and unavailable storage', () => {
    const storage = memoryStorage();
    storage.setItem(accountA, 'unrecognized');
    expect(readCelebrationPreference(storage, accountA)).toBe(false);
    expect(readCelebrationPreference({ getItem: () => { throw new Error('unavailable'); } }, accountA)).toBe(false);
  });

  it('reports failed writes to the caller instead of pretending to save', () => {
    expect(() => writeCelebrationPreference({ setItem: () => { throw new Error('unavailable'); } }, accountA, false)).toThrow('unavailable');
  });
});
