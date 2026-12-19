export const christmasFrameSrc = '/celebrations/christmas-frame.svg';
export const supportsChristmasFrame = (file: File) => ['image/jpeg', 'image/png'].includes(file.type);

async function loadImage(src: string) {
  const image = new Image();
  image.src = src;
  await image.decode();
  return image;
}

/** Create a new upload copy only when the user submits with the frame enabled. */
export async function addChristmasFrame(file: File): Promise<File> {
  if (!supportsChristmasFrame(file)) return file;
  const url = URL.createObjectURL(file);
  const canvas = document.createElement('canvas');
  try {
    const [photo, frame] = await Promise.all([loadImage(url), loadImage(christmasFrameSrc)]);
    const { naturalWidth: w, naturalHeight: h } = photo;
    const scale = Math.min(1, 4096 / Math.max(w, h), Math.sqrt(12_000_000 / (w * h)));
    canvas.width = Math.max(1, Math.round(w * scale));
    canvas.height = Math.max(1, Math.round(h * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Photo frames are unavailable on this device.');
    ctx.drawImage(photo, 0, 0, canvas.width, canvas.height);
    ctx.drawImage(frame, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, file.type, .93));
    if (!blob?.size || blob.type !== file.type || blob.size > 15 * 1024 * 1024) {
      throw new Error('The framed photo couldn’t be saved. Remove the frame or choose a smaller photo.');
    }
    return new File([blob], file.name, { type: blob.type });
  } finally {
    URL.revokeObjectURL(url);
    canvas.width = canvas.height = 1;
  }
}
