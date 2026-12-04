import { describe, expect, it } from 'vitest';
import { recentVAiContext, vAiContextBytes, VAI_GROQ_CONTEXT_BYTES } from './vAiContext';

const user = (content: string) => ({ role: 'user' as const, content });
const assistant = (content: string) => ({ role: 'assistant' as const, content });

describe('Free V-Ai chat context window', () => {
  it('keeps a normal multi-exchange conversation intact', () => {
    const conversation = [
      user('hi'), assistant('hello, how can I help you with VANTA today?'),
      user('how do coins work?'), assistant('VANTA coins are the in-app currency you earn and spend on gifts and badges.'),
      user('and badges?'), assistant('Badges appear on your profile and in live rooms once you equip them.'),
      user('thanks'),
    ];
    const window = recentVAiContext(conversation);
    expect(window).toEqual(conversation);
    expect(vAiContextBytes(conversation)).toBeGreaterThan(300);
    expect(vAiContextBytes(conversation)).toBeLessThan(VAI_GROQ_CONTEXT_BYTES);
  });

  it('sends only the newest turns once the transcript outgrows the budget', () => {
    const turn = (i: number) => [user(`question ${i} ` + 'x'.repeat(4000)), assistant(`answer ${i} ` + 'y'.repeat(4000))];
    const conversation = [...turn(1), ...turn(2), ...turn(3), ...turn(4), user('latest question')];
    const window = recentVAiContext(conversation)!;
    expect(window.at(-1)).toEqual(user('latest question'));
    expect(window[0].role).toBe('user');
    expect(vAiContextBytes(window)).toBeLessThanOrEqual(VAI_GROQ_CONTEXT_BYTES);
    expect(window.length).toBeLessThan(conversation.length);
  });

  it('starts the window on a user turn when the cut lands mid-exchange', () => {
    const conversation = [user('a'.repeat(12000)), assistant('b'.repeat(12000)), user('c'.repeat(12000)), assistant('d'.repeat(100)), user('e')];
    const window = recentVAiContext(conversation)!;
    expect(window[0].role).toBe('user');
    expect(window.at(-1)?.content).toBe('e');
  });

  it('reports no window when a single message is over budget', () => {
    expect(recentVAiContext([user('x'.repeat(VAI_GROQ_CONTEXT_BYTES))])).toBeNull();
    expect(recentVAiContext([])).toBeNull();
  });
});
