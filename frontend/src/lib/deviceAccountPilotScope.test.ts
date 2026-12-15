import { describe, expect, it } from 'vitest';
import { isPilotAccountId } from './deviceAccountApi';
describe('account-switch pilot scope', () => {
  it('defaults to deny, requires an exact configured synthetic ID', () => {
    expect(isPilotAccountId('alice', '')).toBe(false);
    expect(isPilotAccountId(undefined, 'alice,bob')).toBe(false);
    expect(isPilotAccountId('alice', 'alice , bob')).toBe(true);
    expect(isPilotAccountId('bob', 'alice,bob')).toBe(true);
    expect(isPilotAccountId('alic', 'alice,bob')).toBe(false);
    expect(isPilotAccountId('ordinary-user', 'alice,bob')).toBe(false);
  });
});
