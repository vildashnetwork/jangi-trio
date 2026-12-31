self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET' || new URL(event.request.url).origin !== self.location.origin) return;
  event.respondWith(fetch(event.request));
});

self.addEventListener('push', (event) => {
  let payload = {};
  try {
    payload = event.data?.json() || {};
  } catch {
    payload = { body: event.data?.text() || '' };
  }

  event.waitUntil((async () => {
    if (payload.kind === 'chat_message') {
      const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      if (clients.some((client) => client.visibilityState === 'visible' && client.focused)) return;
    }

    const isCall = payload.kind === 'incoming_call';
    await self.registration.showNotification(payload.title || 'Jangi Management', {
      body: payload.body || 'You have a new Jangi notification.',
      icon: '/jangi-icon-192.png',
      badge: '/jangi-icon-192.png',
      tag: isCall ? `jangi-call-${payload.roomName}` : `jangi-${payload.kind || 'notification'}`,
      renotify: isCall,
      requireInteraction: isCall,
      silent: false,
      vibrate: isCall ? [700, 300, 700, 300, 1000] : [200, 100, 200],
      actions: isCall ? [
        { action: 'answer', title: 'Answer' },
        { action: 'decline', title: 'Decline' },
      ] : [],
      data: {
        kind: payload.kind || 'notification',
        roomName: payload.roomName || null,
        url: payload.url || null,
      },
    });
  })());
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil((async () => {
    const defaultPath = event.notification.data?.kind === 'chat_message'
      ? '/activities'
      : event.notification.data?.kind?.startsWith('savings_')
        ? '/savings'
        : '/jangi';
    const requestedPath = event.notification.data?.url;
    const targetPath = typeof requestedPath === 'string'
      && requestedPath.startsWith('/')
      && !requestedPath.startsWith('//')
      ? requestedPath
      : defaultPath;
    const target = new URL(targetPath, self.location.origin);
    if (event.notification.data?.kind === 'incoming_call') {
      target.searchParams.set('incomingCallAction', event.action || 'open');
      if (event.notification.data.roomName) {
        target.searchParams.set('roomName', event.notification.data.roomName);
      }
    }

    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const existing = windows.find((client) => new URL(client.url).origin === self.location.origin);
    if (existing) {
      await existing.navigate(target.href);
      return existing.focus();
    }
    return self.clients.openWindow(target.href);
  })());
});
