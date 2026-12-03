import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { canWarmStartupResources, startupAssetUrls } from './startupResources';

const origin = 'https://vanta.app';
const good = origin + '/_next/static/chunks/app/home/page-1234567890abcdef.js';
const css = origin + '/_next/static/css/1234567890abcdef.css';
const bad = [
  origin + '/api/me',
  origin + '/home',
  origin + '/chat?conversation=123',
  origin + '/_next/static/chunks/page.js',
  good + '?dpl=123',
  origin + '/_next/static/chunks/1234567890abcdef.json',
  'https://other.example/_next/static/chunks/page-1234567890abcdef.js',
];

function worker() {
  const listeners: Record<string, ((event: any) => void)[]> = {};
  const self = {
    location: { origin },
    addEventListener(type: string, fn: (event: any) => void) {
      (listeners[type] ||= []).push(fn);
    },
  };
  const source = readFileSync(new URL('../../public/vanta-sw.js', import.meta.url), 'utf8');
  const context = { self, URL, Set, Promise, Array, Number, Headers } as any;
  runInNewContext(source, context);
  return { context, listeners };
}

describe('startup resource isolation', () => {
  it('deduplicates and accepts only hashed same-origin build assets', () => {
    expect(startupAssetUrls([good, css, good, ...bad].map(name => ({ name })), origin)).toEqual([good, css]);
    const { context } = worker();
    expect(context.startupAssetUrl(good)).toBe(good);
    for (const url of bad) expect(context.startupAssetUrl(url)).toBeNull();
  });
  it('caps the manifest and skips slow, offline, hidden and data-saving sessions', () => {
    expect(startupAssetUrls(Array.from({ length: 80 }, (_, i) => ({ name: origin + '/_next/static/chunks/page-' + i.toString(16).padStart(16, '0') + '.js' })), origin)).toHaveLength(48);
    expect(canWarmStartupResources(true, true, false, { effectiveType: '4g' })).toBe(true);
    expect(canWarmStartupResources(false, true, false)).toBe(false);
    expect(canWarmStartupResources(true, false, false)).toBe(false);
    expect(canWarmStartupResources(true, true, true)).toBe(false);
    expect(canWarmStartupResources(true, true, false, { saveData: true })).toBe(false);
    expect(canWarmStartupResources(true, true, false, { effectiveType: '3g' })).toBe(false);
  });
  it('rejects private, redirected, incorrect-type and personalized responses', () => {
    const { context } = worker();
    const response = (headers: Record<string, string>, extra = {}) => ({
      status: 200, type: 'basic', redirected: false, url: good, headers: new Headers(headers), ...extra,
    });
    const valid = { 'cache-control': 'public, max-age=31536000, immutable', 'content-type': 'application/javascript' };
    expect(context.startupResponseAllowed(response(valid), good)).toBe(true);
    expect(context.startupResponseAllowed(response({ ...valid, 'cache-control': 'private, immutable' }), good)).toBe(false);
    expect(context.startupResponseAllowed(response({ ...valid, 'cache-control': 'public, immutable, no-store' }), good)).toBe(false);
    expect(context.startupResponseAllowed(response({ ...valid, 'content-type': 'text/html' }), good)).toBe(false);
    expect(context.startupResponseAllowed(response({ ...valid, vary: 'Cookie' }), good)).toBe(false);
    expect(context.startupResponseAllowed(response(valid, { redirected: true }), good)).toBe(false);
    expect(context.startupResponseAllowed(response(valid, { status: 206 }), good)).toBe(false);
  });
  it('does not intercept navigation, API, range or authenticated requests', () => {
    const { listeners } = worker();
    for (const request of [
      { url: good, destination: 'document' },
      { url: origin + '/api/me', destination: 'script' },
      { url: good, destination: 'script', headers: new Headers({ Range: 'bytes=0-10' }) },
      { url: good, destination: 'script', headers: new Headers({ Authorization: 'Bearer test' }) },
      { url: good, destination: 'script', cache: 'reload' },
      { url: good, destination: 'script', method: 'POST' },
    ]) {
      let handled = false;
      listeners.fetch[0]({ request: { method: 'GET', cache: 'default', headers: new Headers(), ...request }, respondWith: () => { handled = true; } });
      expect(handled).toBe(false);
    }
    expect(listeners.push).toHaveLength(1);
    expect(listeners.notificationclick).toHaveLength(1);
  });
});
