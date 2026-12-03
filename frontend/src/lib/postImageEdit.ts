export type Point = { x: number; y: number };
export type Crop = { x: number; y: number; width: number; height: number };
export type Stroke = { points: Point[]; color: string; width: number };
export type TextOverlay = Point & { text: string; color: string; size: number };
export const FILTERS = {
  Original: '', Vivid: 'saturate(1.35)', Warm: 'sepia(0.25) saturate(1.15)',
  Cool: 'hue-rotate(12deg) saturate(0.85)', Mono: 'grayscale(1)', Vintage: 'sepia(0.65) contrast(0.9)',
} as const;
export type ImageEdit = {
  turns: number; crop: Crop; brightness: number; contrast: number;
  filter: keyof typeof FILTERS; strokes: Stroke[]; texts: TextOverlay[];
};
export const fullCrop = (): Crop => ({ x: 0, y: 0, width: 1, height: 1 });
export const initialImageEdit = (): ImageEdit => ({
  turns: 0, crop: fullCrop(), brightness: 100, contrast: 100,
  filter: 'Original', strokes: [], texts: [],
});
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

export function cropFromPoints(a: Point, b: Point): Crop {
  const x = clamp(Math.min(a.x, b.x), 0, 0.95);
  const y = clamp(Math.min(a.y, b.y), 0, 0.95);
  return { x, y, width: clamp(Math.abs(a.x - b.x), 0.05, 1 - x),
    height: clamp(Math.abs(a.y - b.y), 0.05, 1 - y) };
}

export function imageGeometry(width: number, height: number, edit: ImageEdit, maxSide = 4096) {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) throw new Error('Invalid image dimensions.');
  const turns = ((edit.turns % 4) + 4) % 4;
  const rotatedWidth = turns % 2 ? height : width;
  const rotatedHeight = turns % 2 ? width : height;
  const c = edit.crop;
  const crop = { x: rotatedWidth * c.x, y: rotatedHeight * c.y,
    width: rotatedWidth * c.width, height: rotatedHeight * c.height };
  const scale = Math.min(1, maxSide / Math.max(crop.width, crop.height), Math.sqrt(12000000 / (crop.width * crop.height)));
  return { turns, rotatedWidth, rotatedHeight, crop, width: Math.max(1, Math.round(crop.width * scale)),
    height: Math.max(1, Math.round(crop.height * scale)) };
}

export function imageEditIsPristine(edit: ImageEdit) {
  return edit.turns % 4 === 0 && edit.crop.x === 0 && edit.crop.y === 0 &&
    edit.crop.width === 1 && edit.crop.height === 1 && edit.brightness === 100 &&
    edit.contrast === 100 && edit.filter === 'Original' && !edit.strokes.length && !edit.texts.length;
}

/** One renderer for the live preview and exported pixels. Draw directly into
 * the cropped output to avoid allocating a second full-resolution bitmap. */
export function renderImageEdit(canvas: HTMLCanvasElement, image: HTMLImageElement, edit: ImageEdit, maxSide = 4096) {
  const g = imageGeometry(image.naturalWidth, image.naturalHeight, edit, maxSide);
  if (canvas.width !== g.width) canvas.width = g.width;
  if (canvas.height !== g.height) canvas.height = g.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Image editing is unavailable on this device.');
  ctx.clearRect(0, 0, g.width, g.height);
  ctx.save();
  ctx.scale(g.width / g.crop.width, g.height / g.crop.height);
  ctx.translate(-g.crop.x, -g.crop.y);
  ctx.translate(g.rotatedWidth / 2, g.rotatedHeight / 2);
  ctx.rotate(g.turns * Math.PI / 2);
  ctx.imageSmoothingQuality = 'high';
  const filter = `brightness(${edit.brightness}%) contrast(${edit.contrast}%) ${FILTERS[edit.filter]}`.trim();
  if (typeof ctx.filter !== 'string' && (edit.brightness !== 100 || edit.contrast !== 100 || edit.filter !== 'Original')) {
    ctx.restore(); throw new Error('Image filters are not supported by this browser.');
  }
  ctx.filter = filter;
  ctx.drawImage(image, -image.naturalWidth / 2, -image.naturalHeight / 2);
  ctx.restore();
  const shortSide = Math.min(g.width, g.height);
  for (const stroke of edit.strokes) {
    if (!stroke.points.length) continue;
    ctx.strokeStyle = stroke.color; ctx.fillStyle = stroke.color;
    ctx.lineWidth = Math.max(1, stroke.width * shortSide);
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    const first = stroke.points[0];
    ctx.beginPath(); ctx.moveTo(first.x * g.width, first.y * g.height);
    for (const p of stroke.points.slice(1)) ctx.lineTo(p.x * g.width, p.y * g.height);
    if (stroke.points.length === 1) {
      ctx.arc(first.x * g.width, first.y * g.height, ctx.lineWidth / 2, 0, Math.PI * 2); ctx.fill();
    } else ctx.stroke();
  }
  for (const layer of edit.texts) {
    const size = Math.max(12, layer.size * shortSide);
    ctx.font = `bold ${size}px sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round'; ctx.lineWidth = Math.max(1, size * 0.08);
    ctx.strokeStyle = '#000000'; ctx.fillStyle = layer.color;
    const lines = layer.text.split('\n');
    lines.forEach((line, i) => {
      const y = layer.y * g.height + (i - (lines.length - 1) / 2) * size * 1.15;
      ctx.strokeText(line, layer.x * g.width, y, g.width * 0.94);
      ctx.fillText(line, layer.x * g.width, y, g.width * 0.94);
    });
  }
}

export async function exportImageEdit(image: HTMLImageElement, file: File, edit: ImageEdit): Promise<File> {
  if (imageEditIsPristine(edit)) return file;
  const canvas = document.createElement('canvas');
  try {
    renderImageEdit(canvas, image, edit);
    const type = file.type === 'image/jpeg' ? 'image/jpeg' : 'image/png';
    const blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(value => value ? resolve(value) : reject(new Error('Could not save edited image.')), type, 0.95);
    });
    if (!blob.size || blob.size > 15 * 1024 * 1024) throw new Error('Edited image exceeds 15 MB. Crop it further or keep the original.');
    if (blob.type !== type) throw new Error('Image export format is unavailable.');
    return new File([blob], file.name.replace(/\.[^.]+$/, '') + '-edited.' + (type === 'image/jpeg' ? 'jpg' : 'png'), { type });
  } finally { canvas.width = 1; canvas.height = 1; }
}
