/** Derive a single real frame only from an unsigned, untransformed public
 * Cloudinary video URL. Never modify private/signed media or arbitrary hosts. */
export function publicVideoPoster(source: string): string {
  try {
    const url = new URL(source);
    if (url.protocol !== 'https:' || url.hostname !== 'res.cloudinary.com' ||
        url.port || url.username || url.password || url.search || url.hash) return '';
    const match = url.pathname.match(/^\/([a-zA-Z0-9_-]+)\/video\/upload\/(v\d+\/[a-zA-Z0-9_/-]+)\.(?:mp4|mov|webm|m4v|ogg|ogv)$/i);
    if (!match || match[2].split('/').includes('..')) return '';
    return `${url.origin}/${match[1]}/video/upload/so_0,c_limit,w_640,q_auto/${match[2]}.jpg`;
  } catch {
    return '';
  }
}

export function isVideoMediaSource(source: string): boolean {
  return /\.(?:mp4|webm|mov|m4v|ogg|ogv|m3u8)(?:[?#]|$)/i.test(source) ||
    /^https:\/\/res\.cloudinary\.com\/[^/]+\/video\/upload\/.*\.(?:mp4|mov|webm)(?:[?#]|$)/i.test(source);
}

export function videoPosterCandidates(source: string, supplied?: string): string[] {
  // Do not send an MP4 (or the source itself) into an image element. Explicit
  // creator-selected posters are preserved ahead of a generated fallback.
  const explicit = supplied?.trim() || '';
  const valid = explicit && explicit !== source && !isVideoMediaSource(explicit) &&
    !/^data:image\/svg/i.test(explicit) &&
    !/(?:^|[\/_-])(?:video-placeholder|placeholder-video|default-thumbnail|play-button|video-icon)(?:[._/?-]|$)/i.test(explicit) &&
    /^(?:https?:\/\/|blob:|data:image\/)/i.test(explicit) ? explicit : '';
  return [...new Set([valid, publicVideoPoster(source)].filter(Boolean))];
}
