import { API_BASE_URL, authHeaders } from './api';

export type RemoteExpression = { id: string; name: string; preview: string; grant: string };
export type ExpressionCatalog = { items: RemoteExpression[]; hasMore: boolean };
export async function fetchExpressionCatalog(token: string, kind: 'gif' | 'sticker', query: string, page: number, signal: AbortSignal): Promise<ExpressionCatalog | null> {
  const response = await fetch(API_BASE_URL + '/api/expressions/catalog', {
    method: 'POST', headers: { ...authHeaders(token), 'Content-Type': 'application/json' },
    body: JSON.stringify({ kind, query, page }), cache: 'no-store', signal,
  });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error('Expression catalog unavailable');
  return response.json();
}
export async function remoteExpressionFile(token: string, media: RemoteExpression): Promise<File> {
  const response = await fetch(API_BASE_URL + '/api/expressions/media', {
    method: 'POST', headers: { ...authHeaders(token), 'Content-Type': 'application/json' },
    body: JSON.stringify({ grant: media.grant }), cache: 'no-store', signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) throw new Error('Expression could not be downloaded');
  const blob = await response.blob();
  if (blob.type !== 'image/gif' || !blob.size || blob.size > 8 * 1024 * 1024) throw new Error('Invalid expression media');
  return new File([blob], 'vanta-' + media.id + '.gif', { type: 'image/gif' });
}
