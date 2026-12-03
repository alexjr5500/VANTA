import { describe, expect, it, vi } from 'vitest';
import { cropFromPoints, imageGeometry, imageEditIsPristine, initialImageEdit, renderImageEdit } from './postImageEdit';

describe('post image editor', () => {
  it('normalizes reverse drag and constrains crop to image bounds', () => {
    expect(cropFromPoints({ x: .8, y: .75 }, { x: .2, y: .25 })).toEqual({
      x: .2, y: .25, width: expect.closeTo(.6), height: .5,
    });
    const edge = cropFromPoints({ x: 1, y: 1 }, { x: 1, y: 1 });
    expect(edge.x + edge.width).toBeLessThanOrEqual(1);
    expect(edge.y + edge.height).toBeLessThanOrEqual(1);
  });

  it('keeps full-resolution pixels for normal images and swaps dimensions on rotation', () => {
    const edit = { ...initialImageEdit(), turns: 1 };
    expect(imageGeometry(1600, 900, edit)).toMatchObject({ width: 900, height: 1600, turns: 1 });
    expect(imageGeometry(1600, 900, { ...edit, crop: { x: 0, y: 0, width: .5, height: .5 } }))
      .toMatchObject({ width: 450, height: 800 });
  });

  it('caps large exports for mobile memory', () => {
    const result = imageGeometry(8000, 6000, initialImageEdit());
    expect(Math.max(result.width, result.height)).toBeLessThanOrEqual(4096);
    expect(result.width * result.height).toBeLessThanOrEqual(12005000);
  });

  it('does not re-encode an unchanged image', () => {
    expect(imageEditIsPristine(initialImageEdit())).toBe(true);
    expect(imageEditIsPristine({ ...initialImageEdit(), brightness: 110 })).toBe(false);
    expect(imageEditIsPristine({ ...initialImageEdit(), filter: 'Mono' })).toBe(false);
    expect(imageEditIsPristine({ ...initialImageEdit(), turns: 4 })).toBe(true);
  });

  it('renders adjustments and annotations into the actual output canvas', () => {
    const ctx = {
      clearRect: vi.fn(), save: vi.fn(), restore: vi.fn(), scale: vi.fn(),
      translate: vi.fn(), rotate: vi.fn(), drawImage: vi.fn(), filter: 'none',
      beginPath: vi.fn(), moveTo: vi.fn(), lineTo: vi.fn(), stroke: vi.fn(),
      strokeText: vi.fn(), fillText: vi.fn(),
    };
    const canvas = { width: 0, height: 0, getContext: () => ctx } as unknown as HTMLCanvasElement;
    const image = { naturalWidth: 1200, naturalHeight: 800 } as HTMLImageElement;
    renderImageEdit(canvas, image, {
      ...initialImageEdit(), turns: 1, brightness: 120, filter: 'Mono',
      strokes: [{ points: [{ x: .2, y: .3 }, { x: .4, y: .5 }], color: '#fff', width: .02 }],
      texts: [{ x: .5, y: .5, text: 'VANTA', color: '#fff', size: .07 }],
    });
    expect(ctx.filter).toContain('brightness(120%)');
    expect(ctx.filter).toContain('grayscale(1)');
    expect(ctx.rotate).toHaveBeenCalledWith(Math.PI / 2);
    expect(ctx.drawImage).toHaveBeenCalledWith(image, -600, -400);
    expect(ctx.lineTo).toHaveBeenCalledWith(320, 600);
    expect(ctx.fillText).toHaveBeenCalledWith('VANTA', 400, 600, 752);
    expect(canvas.width).toBe(800);
    expect(canvas.height).toBe(1200);
  });
});
