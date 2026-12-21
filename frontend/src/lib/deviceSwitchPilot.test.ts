import { describe, it, expect } from 'vitest';
import { parsePendingSwitch } from './deviceSwitchPilot';
describe('device switch recovery metadata', () => {
  const nonce='a'.repeat(64);
  it('accepts only distinct accounts and the exact nonce shape', () => {
    expect(parsePendingSwitch(JSON.stringify({sourceId:'alice',targetId:'bob',nonce,token:'never keep'}))).toEqual({sourceId:'alice',targetId:'bob',nonce});
    expect(parsePendingSwitch(JSON.stringify({sourceId:'alice',targetId:'alice',nonce}))).toBeNull();
    expect(parsePendingSwitch(JSON.stringify({sourceId:'alice',targetId:'bob',nonce:'bad'}))).toBeNull();
    expect(parsePendingSwitch('{')).toBeNull();
  });
});