import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const read = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');
const hook = read('src/lib/hooks/useChatCalls.ts');
const overlay = read('src/components/messages/ChatCallOverlay.tsx');
const layout = read('src/components/AppLayout.tsx');
const history = read('src/app/settings/chat/history/page.tsx');

describe('Direct call redesign contracts', () => {
  it('exposes recovery state and clears its timer on teardown', () => {
    expect(hook).toContain("state === 'disconnected'");
    expect(hook).toContain('setReconnecting(true)');
    expect(hook).toContain('setTimeout(failConnection, 15000)');
    expect(hook).toContain('clearTimeout(disconnectTimerRef.current)');
    expect(layout).toContain('reconnecting={chatCalls.reconnecting}');
  });
  it('does not reset elapsed time on reconnect or log a duration before connection', () => {
    expect(hook).toContain('if (!activeAtRef.current) activeAtRef.current = Date.now()');
    expect(hook).toContain('activeAtRef.current ? Math.max(0, Math.floor((Date.now() - activeAtRef.current) / 1000)) : 0');
  });
  it('keeps call controls stable and surfaces connection state', () => {
    expect(overlay.indexOf('function ControlIconButton')).toBeLessThan(overlay.indexOf('export default function ChatCallOverlay'));
    expect(overlay).toContain('Reconnecting…');
    expect(overlay).toContain('aria-live="polite"');
    expect(overlay).toContain('disabled={cameraBusy}');
  });
  it('uses authenticated call history and actual status filters', () => {
    expect(history).toContain("'/api/calls/history', token");
    expect(history).toContain('Filter call history');
    expect(history).toContain("item.status === 'EXPIRED' || item.status === 'MISSED'");
  });
});
