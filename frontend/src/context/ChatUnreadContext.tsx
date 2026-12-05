'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useAuth } from '@/context/AuthContext';
import { apiGet } from '@/lib/apiClient';
import { createSocket } from '@/lib/socketClient';

type ChatUnreadContextValue = {
  chatUnreadCount: number;
  refreshChatUnread: () => Promise<void>;
  setChatUnread: (count: number) => void;
  clearChatUnread: () => void;
};

const ChatUnreadContext = createContext<ChatUnreadContextValue | null>(null);
const safeCount = (value: unknown) => Number.isFinite(Number(value)) ? Math.max(0, Math.trunc(Number(value))) : 0;

/**
 * Single realtime source of truth for the global Chat unread badge (total
 * unread messages across all conversations). Reuses the existing Socket.IO
 * infrastructure and the backend's authoritative `chat_unread_count` events, so
 * duplicate realtime events can never double-count: every event is applied as a
 * value, never as an increment.
 */
export function ChatUnreadProvider({ children }: { children: React.ReactNode }) {
  const { token, user } = useAuth();
  const userId = user?.id;
  const scope = useMemo(() => ({ token, userId }), [token, userId]);
  const currentScope = useRef(scope);
  currentScope.current = scope;
  const [chatUnreadCount, setChatUnreadCount] = useState(0);
  const fetchingRef = useRef<typeof scope | null>(null);

  const refreshChatUnread = useCallback(async () => {
    if (!token || !userId) { setChatUnreadCount(0); return; }
    if (fetchingRef.current === scope) return;
    fetchingRef.current = scope;
    try {
      const response = await apiGet<{ count?: number }>('/api/messages/unread/count', token, { skipCache: true });
      if (currentScope.current === scope) setChatUnreadCount(safeCount(response?.count));
    } catch {
      // Keep the last known value; the socket will reconcile it.
    } finally {
      if (fetchingRef.current === scope) fetchingRef.current = null;
    }
  }, [token, userId, scope]);

  useEffect(() => {
    if (!token || !userId) { setChatUnreadCount(0); return; }
    let lastAutomaticRead = -Infinity;
    const onFocus = () => {
      if (document.visibilityState === 'hidden' || !navigator.onLine) return;
      const now = Date.now();
      if (now - lastAutomaticRead < 2000) return;
      lastAutomaticRead = now;
      void refreshChatUnread();
    };
    onFocus();
    window.addEventListener('focus', onFocus);
    window.addEventListener('online', onFocus);
    document.addEventListener('visibilitychange', onFocus);

    const socket = createSocket(token, 'chat-unread');
    const onChatUnreadCount = ({ count }: { count: number }) => { if (currentScope.current === scope) setChatUnreadCount(safeCount(count)); };
    socket.on('connect', onFocus);
    socket.on('chat_unread_count', onChatUnreadCount);
    if (user?.status !== 'SUSPENDED') socket.connect();

    return () => {
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('online', onFocus);
      document.removeEventListener('visibilitychange', onFocus);
      socket.off('connect', onFocus);
      socket.off('chat_unread_count', onChatUnreadCount);
      socket.disconnect();
    };
  }, [refreshChatUnread, token, userId, user?.status]);

  const value = useMemo<ChatUnreadContextValue>(() => ({
    chatUnreadCount,
    refreshChatUnread,
    setChatUnread: count => setChatUnreadCount(safeCount(count)),
    clearChatUnread: () => setChatUnreadCount(0),
  }), [chatUnreadCount, refreshChatUnread]);

  return <ChatUnreadContext.Provider value={value}>{children}</ChatUnreadContext.Provider>;
}

export function useChatUnread() {
  const context = useContext(ChatUnreadContext);
  if (!context) throw new Error('useChatUnread must be used within ChatUnreadProvider');
  return context;
}