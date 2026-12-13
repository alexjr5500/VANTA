import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { mapMediaWithLimit } from './statusMediaPerformance';

describe('Status editor performance', () => {
  it('limits concurrent media preparation to two and preserves selection order', async () => {
    let active = 0;
    let peak = 0;
    const result = await mapMediaWithLimit([4, 1, 3, 2], 2, async value => {
      active++;
      peak = Math.max(peak, active);
      await new Promise<void>(resolve => setTimeout(resolve, value));
      active--;
      return value * 2;
    });
    expect(peak).toBe(2);
    expect(result).toEqual([8, 2, 6, 4]);
    expect(await mapMediaWithLimit([], 2, async value => value)).toEqual([]);
  });
  it('avoids waiting for an exiting editor and loads video UI only when needed', () => {
    const read = (file: string) => readFileSync(resolve(process.cwd(), 'src/components/story', file), 'utf8');
    const shell = read('StoryComposer.tsx');
    const media = read('StoryMediaEditor.tsx');
    const gallery = read('StatusGallerySheet.tsx');
    expect(shell).not.toContain('mode="wait"');
    expect(shell).toContain('reducedMotion ? 0 : 0.12');
    expect(media).toContain("dynamic(() => import('@/components/story/StatusVideoPreview')");
    expect(media).toContain('mapMediaWithLimit(files, 2');
    expect(media).toContain('window.cancelAnimationFrame(frame)');
    expect(media).toContain('session !== sessionRef.current');
    expect(gallery).toContain('decoding="async"');
    expect(gallery).toContain('selectedByNativeId.get(item.id)');
  });
});
