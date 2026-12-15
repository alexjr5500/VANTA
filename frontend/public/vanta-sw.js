/*!
 * VANTA — push notification service worker
 *
 * Receives Web Push messages from the VANTA backend (delivered through the
 * browser's push service) and renders them as REAL OS-level notifications even
 * when the VANTA app is closed/backgrounded/locked, and routes taps/actions
 * back into the app (Answer/Decline for incoming calls).
 *
 * IMPORTANT: served verbatim from frontend/public/vanta-sw.js (never processed
 * by Next.js). Plain JavaScript, no imports. Bump the version to force updates.
 */
/* vanta-sw version: 1.3.0 */

'use strict';

var VANTA_ICON = '/branding/pwa-192.png';
var VANTA_RINGTONE = '/sounds/vanta-ringtone.mp3';

// Call events that only dismiss a visible incoming-call notification.
var CALL_RESOLUTIONS = new Set([
  'call_cancelled',
  'call_answered',
  'call_declined',
  'call_ended',
  'missed_call',
]);

// CallIds the page confirmed it handled via its realtime socket while focused:
// we must not show a duplicate OS notification for those.
var handledCalls = new Set();
// Durable fence, separate from public asset cache. A missing record means a
// legacy installation; storage errors must fail closed. Serialize displays,
// notification actions and fence changes inside the active worker.
var OWNER_CACHE = 'vanta-notification-owner-v1';
var OWNER_KEY = new URL('/__vanta_notification_owner', self.location.origin).href;
var ownerQueue = Promise.resolve();
function withOwnerQueue(work) {
  var result = ownerQueue.catch(function () {}).then(work);
  ownerQueue = result.catch(function () {});
  return result;
}
async function readOwner() {
  var cache = await caches.open(OWNER_CACHE);
  var record = await cache.match(OWNER_KEY);
  return record ? await record.json() : null;
}
async function ownerAllows(data) {
  try {
    var fence = await readOwner();
    return !fence || (typeof fence.owner === 'string' && fence.owner.length > 0 && data && data.vantaRecipient === fence.owner);
  } catch (_) { return false; }
}
self.addEventListener('message', function (event) {
  var data = event.data;
  if (!data || data.type !== 'vanta-set-notification-owner' || !event.ports || !event.ports[0]) return;
  var port = event.ports[0];
  try {
    if (!event.source || new URL(event.source.url).origin !== self.location.origin ||
        (data.owner !== null && (typeof data.owner !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(data.owner)))) {
      port.postMessage({ok:false}); return;
    }
  } catch (_) { port.postMessage({ok:false}); return; }
  event.waitUntil(withOwnerQueue(async function () {
    try {
      var cache = await caches.open(OWNER_CACHE);
      var before = await readOwner();
      await cache.put(OWNER_KEY, new Response(JSON.stringify({owner:data.owner}), {headers:{'Content-Type':'application/json'}}));
      if (!before || before.owner !== data.owner || data.owner === null) {
        var notifications = await self.registration.getNotifications();
        notifications.forEach(function (notification) { notification.close(); });
        handledCalls.clear();
      }
      port.postMessage({ok:true});
    } catch (_) { port.postMessage({ok:false}); }
  }));
});
// A new worker takes control immediately so a stale worker cannot render
// legacy messages while the page negotiates the durable fence.
self.addEventListener('install', function (event) { event.waitUntil(self.skipWaiting()); });
self.addEventListener('activate', function (event) { event.waitUntil(self.clients.claim()); });

/* ------------------------------------------------------------------------- */
/* page <-> SW coordination                                                  */
/* ------------------------------------------------------------------------- */

self.addEventListener('message', function (event) {
  var data = event && event.data;
  if (!data || typeof data !== 'object') return;
  if (data.type === 'vanta-call-handled' && data.callId) {
    handledCalls.add(String(data.callId));
    scheduleHandledPrune();
  } else if (data.type === 'vanta-dismiss-call' && data.callId) {
    if (event.waitUntil) event.waitUntil(dismissCallNotification(String(data.callId)));
    else void dismissCallNotification(String(data.callId));
  }
});

function scheduleHandledPrune() {
  // Only needs to survive the server-side ringing window (90s).
  setTimeout(function () { handledCalls = new Set(); }, 3 * 60 * 1000);
}

function sendToClients(message) {
  try {
    return self.clients.matchAll({ type: 'window' }).then(function (clients) {
      clients.forEach(function (client) { client.postMessage(message); });
    });
  } catch (err) {
    return Promise.resolve();
  }
}

function hasFocusedApp() {
  if (!self.clients || !self.clients.matchAll) return Promise.resolve(false);
  try {
    return self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (clients) {
      return clients.some(function (c) { return c.focused && c.visibilityState === 'visible'; });
    });
  } catch (err) {
    return Promise.resolve(false);
  }
}

function dismissCallNotification(callId) {
  if (!self.registration) return Promise.resolve();
  try {
    return self.registration.getNotifications({ tag: 'vanta-call-' + callId }).then(function (list) {
      list.forEach(function (n) { n.close(); });
    });
  } catch (err) {
    return Promise.resolve();
  }
}

/* ------------------------------------------------------------------------- */
/* tap routing                                                               */
/* ------------------------------------------------------------------------- */

function appOrigin() {
  try {
    var scope = self.registration && self.registration.scope ? self.registration.scope : null;
    if (scope) return String(scope).replace(/\/+$/, '');
  } catch (err) { /* fall through */ }
  return '';
}

function buildTargetUrl(data) {
  var origin = appOrigin();
  if (!data) return origin + '/notifications';
  if (data.type === 'chat_request' || data.entityType === 'chat_request') return origin + '/chat/requests';
  if (data.type === 'delegation_invite' || data.entityType === 'account_delegation') return origin + '/settings/security/delegation';
  if (data.conversationId) return origin + '/chat?conversation=' + encodeURIComponent(data.conversationId);
  if (data.streamId) return origin + '/live/' + encodeURIComponent(data.streamId);
  if (data.reelId || data.videoId) return origin + '/reels/' + encodeURIComponent(data.reelId || data.videoId);
  if (data.postId) return origin + '/post/' + encodeURIComponent(data.postId) + (data.commentId ? '#comments' : '');
  if (data.followerUsername) return origin + '/profile/' + encodeURIComponent(data.followerUsername);
  if (data.transactionId) return origin + '/balance/transactions';
  return origin + '/notifications';
}

function buildCallIntentUrl(data, action) {
  var origin = appOrigin();
  var qs = 'vantaCall=' + encodeURIComponent(action) +
    '&callId=' + encodeURIComponent(String(data.callId || '')) +
    '&conversation=' + encodeURIComponent(String(data.conversationId || '')) +
    '&caller=' + encodeURIComponent(String(data.callerId || '')) +
    '&type=' + (data.callType === 'video' ? 'video' : 'voice');
  if (data.callerName) qs += '&name=' + encodeURIComponent(String(data.callerName).slice(0, 80));
  return origin + '/chat?' + qs;
}
/* ------------------------------------------------------------------------- */
/* notification rendering                                                    */
/* ------------------------------------------------------------------------- */

function buildOptions(data) {
  var options = {
    body: data.body || '',
    icon: data.icon || VANTA_ICON,
    badge: data.badge || VANTA_ICON,
    data: data.data || {},
    tag: data.tag || (data.eventId ? 'vanta-event-' + String(data.eventId) : undefined),
    renotify: Boolean(data.renotify && (data.tag || data.eventId)),
    requireInteraction: Boolean(data.requireInteraction),
  };
  if (data.vibrate) options.vibrate = data.vibrate;
  if (data.sound) options.sound = data.sound;

  if (data.type === 'incoming_call') {
    options.tag = data.tag || 'vanta-call-' + String((data.data && data.data.callId) || data.eventId);
    options.renotify = true;
    options.requireInteraction = true;
    options.sound = data.sound || VANTA_RINGTONE;
    options.actions = [
      { action: 'answer', title: 'Answer' },
      { action: 'decline', title: 'Decline' },
    ];
  }
  return options;
}

function handlePush(payload) {
  if (!payload || !payload.eventId) return;
  var type = String(payload.type || '');

  // State-change pushes only dismiss the matching call notification + ping the app.
  if (CALL_RESOLUTIONS.has(type)) {
    var callId = payload.data && payload.data.callId;
    if (callId) handledCalls.add(String(callId));
    scheduleHandledPrune();
    return Promise.all([
      dismissCallNotification(String(callId || '')),
      sendToClients({ type: 'vanta-call-resolved', callId: callId, resolution: type }),
    ]);
  }

  return (async function () {
    if (type === 'incoming_call') {
      var ringCallId = payload.data && payload.data.callId;
      var expiresAt = Number(payload.data && payload.data.expiresAt);
      if (expiresAt > 0 && expiresAt <= Date.now()) return;
      // The page already surfaced this exact call via socket while focused.
      if (handledCalls.has(String(ringCallId))) return;
      var focused = await hasFocusedApp();
      if (focused) {
        // Foreground: the in-app UI owns the ring. Tell the page a push arrived
        // (it may live on another tab of this window).
        if (ringCallId) handledCalls.add(String(ringCallId));
        await sendToClients({ type: 'vanta-call-ingress', callId: ringCallId, payload: payload });
        // Still notify when this window is not the ACTIVE tab.
        if (await hasFocusedApp()) return;
      }
    } else if (await hasFocusedApp()) {
      // Ordinary notifications are already shown by the realtime UI.
      return;
    }

    if (!self.registration || !self.registration.showNotification) return;
    try {
      await self.registration.showNotification(payload.title || 'VANTA', buildOptions(payload));
    } catch (err) {
      // Preserve the tag on retry; dropping it creates duplicate alerts.
      try {
        var opts = buildOptions(payload);
        opts.renotify = false;
        await self.registration.showNotification(payload.title || 'VANTA', opts);
      } catch (err2) {
        /* ignore */
      }
    }
  })();
}

self.addEventListener('push', function (event) {
  if (!event.data || !event.waitUntil) return;
  event.waitUntil(
    Promise.resolve(event.data.text && event.data.text())
      .then(function (raw) {
        if (!raw) return;
        var payload;
        try {
          payload = JSON.parse(raw);
        } catch (err) {
          try { payload = event.data.json(); } catch (err2) { return; }
        }
        return withOwnerQueue(async function () { if (await ownerAllows(payload.data)) await handlePush(payload); });
      })
      .catch(function () {})
  );
});

self.addEventListener('notificationclick', function (event) {
  if (!event || !event.notification) return;
  var data = event.notification.data || {};
  var action = event.action || data.action;
  event.notification.close();

  event.waitUntil(withOwnerQueue(async function () {
    if (!await ownerAllows(data)) return;
    var url = action === 'answer' || action === 'decline' ? buildCallIntentUrl(data, action) : buildTargetUrl(data);
    await self.clients.openWindow(url).catch(function () {});
  }));
});

/* Let the page know the browser rotated or dropped the subscription. */
self.addEventListener('pushsubscriptionchange', function (event) {
  function snapshot(sub) {
    if (!sub) return null;
    return { endpoint: sub.endpoint, expirationTime: sub.expirationTime, keys: { p256dh: sub.keys && sub.keys.p256dh, auth: sub.keys && sub.keys.auth } };
  }
  event.waitUntil(
    sendToClients({
      type: 'vanta-push-subscription-changed',
      oldSubscription: snapshot(event.oldSubscription),
      newSubscription: snapshot(event.newSubscription),
    })
  );
});

/* Public, content-hashed build resources only. Never cache navigations, RSC,
 * API responses, uploads, account data or cross-origin resources. */
var STARTUP_CACHE = 'vanta-startup-assets-v1';
var STARTUP_MAX_ITEMS = 48;
var STARTUP_MAX_BYTES = 1024 * 1024;
var startupQueue = Promise.resolve();

function startupAssetUrl(raw) {
  try {
    var u = new URL(raw, self.location.origin);
    if (u.origin !== self.location.origin || u.username || u.password || u.search || u.hash) return null;
    if (!/^\/_next\/static\/(?:chunks|css|media)\/(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_-]*[a-f0-9]{16,}[A-Za-z0-9_.-]*\.(?:js|css|woff2?)$/.test(u.pathname)) return null;
    return u.href;
  } catch (_) { return null; }
}
function startupResponseAllowed(response, url) {
  if (!response || response.status !== 200 || response.type !== 'basic' || response.redirected || response.url !== url) return false;
  var cc = response.headers.get('cache-control') || '';
  var mime = (response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
  if (!/\bpublic\b/i.test(cc) || !/\bimmutable\b/i.test(cc) || /\b(?:private|no-store|no-cache)\b/i.test(cc) || response.headers.has('vary') && /(?:cookie|authorization|\*)/i.test(response.headers.get('vary'))) return false;
  return url.endsWith('.js') ? /^(?:application|text)\/(?:javascript|ecmascript)$/.test(mime)
    : url.endsWith('.css') ? mime === 'text/css'
    : /^(?:font\/woff2?|application\/(?:font-woff|octet-stream))$/.test(mime);
}
async function warmStartupAssets(rawUrls, clientId) {
  var urls = Array.from(new Set(rawUrls.slice(0, STARTUP_MAX_ITEMS).map(startupAssetUrl).filter(Boolean)));
  if (!urls.length) return;
  var cache = await caches.open(STARTUP_CACHE);
  for (var url of urls) {
    try {
      var client = await self.clients.get(clientId);
      if (!client || client.visibilityState !== 'visible') break;
      if (await cache.match(url)) continue;
      var response = await fetch(url, { credentials: 'omit', mode: 'same-origin', redirect: 'error', cache: 'default' });
      if (!startupResponseAllowed(response, url)) continue;
      // Bound actual decoded body size, not just the advertised wire size.
      var length = Number(response.headers.get('content-length'));
      if (length > STARTUP_MAX_BYTES || !response.body) continue;
      var reader = response.clone().body.getReader();
      var bytes = 0;
      while (true) {
        var part = await reader.read();
        if (part.done) break;
        bytes += part.value.byteLength;
        if (bytes > STARTUP_MAX_BYTES) { void reader.cancel(); break; }
      }
      if (bytes > STARTUP_MAX_BYTES) { void response.body.cancel(); continue; }
      var keys = await cache.keys();
      while (keys.length >= STARTUP_MAX_ITEMS) await cache.delete(keys.shift());
      await cache.put(url, response);
    } catch (_) { /* optional acceleration must never break the app */ }
  }
}
self.addEventListener('message', function (event) {
  if (!event.data || event.data.type !== 'vanta-warm-startup-assets' || !Array.isArray(event.data.urls) || !event.source || !event.source.url || !event.source.id) return;
  try { if (new URL(event.source.url).origin !== self.location.origin) return; } catch (_) { return; }
  startupQueue = startupQueue.catch(function () {}).then(function () { return warmStartupAssets(event.data.urls, event.source.id); }).catch(function () {});
  event.waitUntil(startupQueue);
});
self.addEventListener('fetch', function (event) {
  var req = event.request;
  if (req.method !== 'GET' || !['script', 'style', 'font'].includes(req.destination) ||
      req.headers.has('range') || req.headers.has('authorization') || req.cache === 'reload' || req.cache === 'no-store' || req.cache === 'no-cache' ||
      !startupAssetUrl(req.url)) return;
  event.respondWith((async function () {
    try {
      var cache = await caches.open(STARTUP_CACHE);
      var hit = await cache.match(req.url);
      if (hit && startupResponseAllowed(hit, req.url)) return hit;
    } catch (_) { /* storage may be disabled or evicted */ }
    return fetch(req);
  })());
});
self.addEventListener('activate', function (event) {
  event.waitUntil(caches.keys().then(function (keys) {
    return Promise.all(keys.filter(function (key) {
      return key.startsWith('vanta-startup-assets-') && key !== STARTUP_CACHE;
    }).map(function (key) { return caches.delete(key); }));
  }).catch(function () {}));
});
