import { describe, it, expect, vi, afterEach } from 'vitest';
import { streamVAi } from './vAiStream';
afterEach(() => vi.unstubAllGlobals());
describe('V-Ai stream client', () => {
  function response(text: string) {
    return new Response(new ReadableStream({start(c){ const b=new TextEncoder().encode(text); for(const x of b)c.enqueue(Uint8Array.of(x)); c.close(); }}), {status:200});
  }
  it('decodes fragmented UTF-8 deltas and requires explicit completion', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response('{"type":"delta","text":"hé"}\n{"type":"done"}\n')));
    const delta = vi.fn();
    await streamVAi('token','auto',[{role:'user',content:'hello'}],new AbortController().signal,delta);
    expect(delta).toHaveBeenCalledWith('hé');
  });
  it('does not mislabel disconnected streams as successful', async () => {
    vi.stubGlobal('fetch',vi.fn().mockResolvedValue(response('{"type":"delta","text":"partial"}\n')));
    await expect(streamVAi('token','auto',[{role:'user',content:'hello'}],new AbortController().signal,vi.fn())).rejects.toThrow('Response ended unexpectedly');
  });
});
