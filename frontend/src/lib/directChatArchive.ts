/** Derive a private conversation's shared-content index from authorized history.
 * Never infer other conversation membership or turn arbitrary links into previews. */
export type SharedAttachment = { id?: string; fileId?: string; url: string; fileType: string; fileName?: string; fileSize?: number; messageId: string; timestamp: string };
export type SharedLink = { href: string; host: string; messageId: string; timestamp: string };
type ArchiveMessage = { id: string; conversationId?: string; timestamp: string; text: string; type?: string; pending?: boolean; failed?: boolean; deletedAt?: string | null; attachments?: Omit<SharedAttachment, 'messageId' | 'timestamp'>[] };

export function safeSharedHref(value: string): string | null {
  try {
    const url = new URL(value);
    return (url.protocol === 'https:' || url.protocol === 'http:') && !url.username && !url.password ? url.href : null;
  } catch { return null; }
}

export function buildDirectArchive(messages: readonly ArchiveMessage[], conversationId: string) {
  const media: SharedAttachment[] = [], files: SharedAttachment[] = [], links: SharedLink[] = [];
  const seenAttachments = new Set<string>(), seenLinks = new Set<string>();
  for (const message of [...messages].reverse()) {
    if (message.conversationId !== conversationId || message.pending || message.failed || message.deletedAt) continue;
    const attachmentUrls = new Set<string>();
    for (const [index, attachment] of (message.attachments ?? []).entries()) {
      const href = safeSharedHref(attachment.url);
      if (!href) continue;
      attachmentUrls.add(href);
      const key = message.id + ':' + (attachment.id || attachment.fileId || index);
      if (seenAttachments.has(key)) continue;
      seenAttachments.add(key);
      const item = { ...attachment, url: href, messageId: message.id, timestamp: message.timestamp };
      (['IMAGE', 'VIDEO'].includes(attachment.fileType) ? media : files).push(item);
    }
    // Structured payloads (locations, contacts, polls, etc.) are not shared links.
    if (message.type && !['TEXT','IMAGE','VIDEO','FILE','AUDIO'].includes(message.type.toUpperCase())) continue;
    for (const match of message.text.matchAll(/https?:\/\/[^\s<>"']+/gi)) {
      const href = safeSharedHref(match[0].replace(/[.,!?;:)\]]+$/, ''));
      if (!href || attachmentUrls.has(href) || seenLinks.has(href)) continue;
      const url = new URL(href);
      // Signed media is for the media/file tabs, not a shareable external URL.
      if (url.pathname.startsWith('/api/media/private/')) continue;
      seenLinks.add(href);
      links.push({ href, host: url.hostname, messageId: message.id, timestamp: message.timestamp });
    }
  }
  return { media, files, links };
}
