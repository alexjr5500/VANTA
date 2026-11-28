'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useAuth } from '@/context/AuthContext';
import { apiGet } from '@/lib/apiClient';
import { createSocket } from '@/lib/socketClient';
import { emitProfileMediaUpdate, ProfileMediaUpdate, versionMediaUrl } from '@/lib/profileMedia';
import type { VerificationType } from '@/types/verification';

export type VantaNotification = {
  id: string;
  type: string;
  title?: string | null;
  message?: string | null;
  read: boolean;
  readAt?: string | null;
  createdAt: string;
  actorId?: string | null;
  entityType?: string | null;
  entityId?: string | null;
  data?: Record<string, unknown> | string | null;
  actor?: { id: string; username: string; fullName?: string | null; avatar?: string | null; verified?: boolean; verificationType?: VerificationType | null } | null;
};

type NotificationContextValue = {
  unreadCount: number;
  latestNotification: VantaNotification | null;
  notificationRevision: number;
  reconcileUnreadCount: () => Promise<void>;
  setAuthoritativeUnreadCount: (_count: number) => void;
  decrementUnreadCount: () => void;
  clearUnreadCount: () => void;
  dismissLatestNotification: () => void;
};

const NotificationContext = createContext<NotificationContextValue | null>(null);
const safeCount = (value: unknown) => Number.isFinite(Number(value)) ? Math.max(0, Math.trunc(Number(value))) : 0;
const CHAT_NOTIFICATION_TYPES = new Set(['message', 'group', 'channel', 'direct_message', 'chat_message']);
const isChatNotification = (notification: VantaNotification) => CHAT_NOTIFICATION_TYPES.has(notification.type.trim().toLowerCase());

export function NotificationProvider({ children }: { children: React.ReactNode }) {
  const { token, user } = useAuth();
  const userId = user?.id;
  const scope = useMemo(() => ({ token, userId }), [token, userId]);
  const currentScope = useRef(scope);
  currentScope.current = scope;
  const [unreadCount, setUnreadCount] = useState(0);
  const [latestNotification, setLatestNotification] = useState<VantaNotification | null>(null);
  const [notificationRevision, setNotificationRevision] = useState(0);
  const seenNotifications = useRef<{ userId: string | undefined; ids: Set<string> }>({ userId, ids: new Set() });
  const setAuthoritativeUnreadCount = useCallback((count: number) => setUnreadCount(safeCount(count)), []);
  const decrementUnreadCount = useCallback(() => setUnreadCount(count => Math.max(0, count - 1)), []);
  const clearUnreadCount = useCallback(() => setUnreadCount(0), []);
  const dismissLatestNotification = useCallback(() => setLatestNotification(null), []);

  useEffect(() => {
    seenNotifications.current = { userId, ids: new Set() };
    setLatestNotification(null);
    setUnreadCount(0);
    setNotificationRevision(0);
  }, [userId]);

  const reconcileUnreadCount = useCallback(async () => {
    if (!token || !userId) { setUnreadCount(0); return; }
    const response = await apiGet<{ unreadCount?: number; count?: number }>('/api/notifications/unread-count', token, { skipCache: true });
    if (currentScope.current === scope) setUnreadCount(safeCount(response.unreadCount ?? response.count));
  }, [token, userId, scope]);

  useEffect(() => {
    if (!token || !userId) { setUnreadCount(0); setLatestNotification(null); return; }
    // Initial, reconnect and focus refreshes may arrive together. Coalesce
    // only automatic reads; explicit reconciliation remains independent.
    let disposed = false;
    let refreshing = false;
    let refreshAgain = false;
    const refresh = async () => {
      if (disposed || document.visibilityState === 'hidden' || !navigator.onLine) return;
      if (refreshing) { refreshAgain = true; return; }
      refreshing = true;
      try {
        await reconcileUnreadCount();
      } catch {
        // Retain the last badge; reconnect/focus or the next tick reconciles.
      } finally {
        refreshing = false;
        if (refreshAgain && !disposed) {
          refreshAgain = false;
          void refresh();
        }
      }
    };
    void refresh();
    window.addEventListener('focus', refresh);
    window.addEventListener('online', refresh);
    document.addEventListener('visibilitychange', refresh);
    const interval = window.setInterval(refresh, 60_000);
    const socket = createSocket(token, 'notifications');
    const onNotification = (notification: VantaNotification) => {
      // Chat activity belongs exclusively to Chats. Ignore it before it can
      // affect the Notifications badge or trigger the feed refresh.
      if (disposed || currentScope.current !== scope || !notification?.id || isChatNotification(notification)) return;
      const seen = seenNotifications.current;
      if (seen.userId !== userId || seen.ids.has(notification.id)) return;
      seen.ids.add(notification.id);
      if (seen.ids.size > 512) {
        const oldest = seen.ids.values().next().value;
        if (oldest !== undefined) seen.ids.delete(oldest);
      }
      setLatestNotification(notification);
      // The server sends the authoritative unread count separately. Never
      // increment locally on repeated socket deliveries or out-of-order counts.
      setNotificationRevision(revision => revision + 1);
      void refresh();
    };
    const onCount = ({ count }: { count: number }) => { if (!disposed && currentScope.current === scope) setUnreadCount(safeCount(count)); };
    const onRead = () => { if (!disposed && currentScope.current === scope) setNotificationRevision(revision => revision + 1); };
    const onDeleted = onRead;
    const onProfileUpdated = (update: ProfileMediaUpdate) => {
      const version = Number(update.updatedAt) || Date.now();
      emitProfileMediaUpdate({
        ...update,
        avatar: versionMediaUrl(update.avatar, version),
        bannerUrl: versionMediaUrl(update.bannerUrl, version),
        updatedAt: version,
      });
    };
    socket.on('connect', refresh);
    socket.on('new_notification', onNotification);
    socket.on('unread_count', onCount);
    socket.on('notifications_read', onRead);
    socket.on('notification_deleted', onDeleted);
    socket.on('profile_updated', onProfileUpdated);
    socket.connect();
    return () => {
      disposed = true;
      window.removeEventListener('focus', refresh);
      window.removeEventListener('online', refresh);
      document.removeEventListener('visibilitychange', refresh);
      window.clearInterval(interval);
      socket.off('connect', refresh);
      socket.off('new_notification', onNotification);
      socket.off('unread_count', onCount);
      socket.off('notifications_read', onRead);
      socket.off('notification_deleted', onDeleted);
      socket.off('profile_updated', onProfileUpdated);
      socket.disconnect();
    };
  }, [reconcileUnreadCount, token, userId, scope]);

  const value = useMemo<NotificationContextValue>(() => ({
    unreadCount,
    latestNotification,
    notificationRevision,
    reconcileUnreadCount,
    setAuthoritativeUnreadCount,
    decrementUnreadCount,
    clearUnreadCount,
    dismissLatestNotification,
  }), [latestNotification, notificationRevision, reconcileUnreadCount, unreadCount, setAuthoritativeUnreadCount, decrementUnreadCount, clearUnreadCount, dismissLatestNotification]);

  return <NotificationContext.Provider value={value}>{children}</NotificationContext.Provider>;
}

export function useNotifications() {
  const context = useContext(NotificationContext);
  if (!context) throw new Error('useNotifications must be used within NotificationProvider');
  return context;
}