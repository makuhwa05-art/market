import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  BadgeCheck,
  Check,
  CheckCheck,
  Clock,
  Languages,
  MessageSquare,
  RotateCcw,
  Search,
  Send,
  Sparkles,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useRealtimeEvent } from '../hooks/useRealtimeAndPWA';
import { LANGUAGE_LABELS } from '../i18n/translations';
import type { ChatConversationItem, ChatMessageItem } from '../types';
import { resolveThumbUrl } from '../utils/assetResolver';
import { formatDisplayName, getDisplayInitials } from '../utils/displayName';
import { LinkifiedText } from './LinkifiedText';

interface ChatModalProps {
  isOpen: boolean;
  initialRecipientId?: number | null;
  onClose: () => void;
}

type LocalChatMessage = ChatMessageItem & {
  clientTempId?: string | null;
  deliveryState?: 'sending' | 'sent' | 'failed';
};

// Module-level cache for 0ms instant thread switching across modal reopen
const threadCache = new Map<
  number,
  { otherUser: ChatConversationItem['otherUser'] | null; messages: LocalChatMessage[] }
>();
let conversationsCache: ChatConversationItem[] = [];

function formatMessageTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
}

function formatDateLabel(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const today = new Date();
  const yest = new Date();
  yest.setDate(today.getDate() - 1);
  if (d.toDateString() === today.toDateString()) return 'Today';
  if (d.toDateString() === yest.toDateString()) return 'Yesterday';
  return d.toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' });
}

function formatConvTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const today = new Date();
  if (d.toDateString() === today.toDateString()) {
    return formatMessageTime(iso);
  }
  const yest = new Date();
  yest.setDate(today.getDate() - 1);
  if (d.toDateString() === yest.toDateString()) return 'Yesterday';
  return d.toLocaleDateString([], { day: 'numeric', month: 'short' });
}

function AvatarCircle({
  src,
  name,
  size = 'md',
}: {
  src?: string | null;
  name: string;
  size?: 'sm' | 'md';
}) {
  const dims = size === 'sm' ? 'w-9 h-9 text-xs' : 'w-11 h-11 text-sm';
  if (src) {
    return (
      <img
        src={resolveThumbUrl(src, 160) ?? src}
        alt={formatDisplayName(name)}
        loading="lazy"
        decoding="async"
        className={`${dims} rounded-full object-contain bg-white border border-[#E5EAF1] shrink-0`}
      />
    );
  }
  return (
    <div
      className={`${dims} rounded-full bg-[#EAF3FF] border border-[#CFE2FF] text-[#1455B8] font-bold flex items-center justify-center shrink-0`}
    >
      {getDisplayInitials(name)}
    </div>
  );
}

export function ChatModal({ isOpen, initialRecipientId = null, onClose }: ChatModalProps) {
  const { user, authHeaders, updateUser, language, t, refreshChatUnread } = useAuth();
  const [conversations, setConversations] = useState<ChatConversationItem[]>(conversationsCache);
  const [selectedUserId, setSelectedUserId] = useState<number | null>(initialRecipientId);
  const [otherUser, setOtherUser] = useState<ChatConversationItem['otherUser'] | null>(null);
  const [messages, setMessages] = useState<LocalChatMessage[]>([]);
  const [loadingList, setLoadingList] = useState(false);
  const [loadingThread, setLoadingThread] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [draft, setDraft] = useState('');
  const [error, setError] = useState('');
  const [showOriginalIds, setShowOriginalIds] = useState<Set<number>>(new Set());
  const [translatingId, setTranslatingId] = useState<number | null>(null);
  const [typingUsers, setTypingUsers] = useState<Map<number, number>>(new Map());
  const bottomRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const typingThrottleRef = useRef<number>(0);
  const typingStopTimerRef = useRef<number | null>(null);
  const tempSeqRef = useRef<number>(1);
  const prevMsgCountRef = useRef<number>(0);

  const markThreadRead = useCallback(
    (otherId: number) => {
      if (!user) return;
      void fetch(`/api/chat/read/${otherId}`, {
        method: 'POST',
        headers: authHeaders(),
      }).then((r) => {
        if (r.ok) {
          refreshChatUnread();
        }
      });
    },
    [user, authHeaders, refreshChatUnread]
  );

  const loadConversations = useCallback(
    async (silent = false) => {
      if (!user) return;
      if (!silent && conversationsCache.length === 0) setLoadingList(true);
      try {
        const res = await fetch('/api/chat/conversations', { headers: authHeaders() });
        if (!res.ok) return;
        const data = await res.json();
        const list = (data.conversations ?? []) as ChatConversationItem[];
        conversationsCache = list;
        setConversations(list);
      } finally {
        if (!silent) setLoadingList(false);
      }
    },
    [user, authHeaders]
  );

  const loadThread = useCallback(
    async (otherId: number) => {
      if (!user) return;
      setError('');
      const cached = threadCache.get(otherId);
      if (cached) {
        setOtherUser(cached.otherUser);
        setMessages(cached.messages);
        setLoadingThread(false);
      } else {
        setLoadingThread(true);
      }

      try {
        const res = await fetch(`/api/chat/messages/${otherId}`, { headers: authHeaders() });
        const data = await res.json();
        if (!res.ok) {
          if (!cached) setError(data.error || 'Could not load conversation.');
          return;
        }
        const loadedPartner = (data.otherUser ?? null) as ChatConversationItem['otherUser'] | null;
        const loadedMsgs = (data.messages ?? []) as LocalChatMessage[];
        setOtherUser(loadedPartner);
        setMessages((prev) => {
          // Preserve any in-flight optimistic messages for this thread
          const pending = prev.filter(
            (m) => m.deliveryState === 'sending' || m.deliveryState === 'failed'
          );
          const merged = [
            ...loadedMsgs,
            ...pending.filter((p) => !loadedMsgs.some((lm) => lm.originalText === p.originalText && lm.senderId === p.senderId && Math.abs(Date.parse(lm.createdAt) - Date.parse(p.createdAt)) < 15000)),
          ];
          threadCache.set(otherId, { otherUser: loadedPartner, messages: merged });
          return merged;
        });
        setConversations((prev) => {
          const next = prev.map((c) =>
            c.otherUser.id === otherId ? { ...c, unreadCount: 0 } : c
          );
          conversationsCache = next;
          return next;
        });
        refreshChatUnread();
      } catch {
        if (!cached) setError('Unable to reach messaging server.');
      } finally {
        setLoadingThread(false);
      }
    },
    [user, authHeaders, refreshChatUnread]
  );

  // Sync open / initial recipient
  useEffect(() => {
    if (!isOpen || !user) return;
    void loadConversations(conversationsCache.length > 0);
    if (initialRecipientId && initialRecipientId !== user.id) {
      setSelectedUserId(initialRecipientId);
      void loadThread(initialRecipientId);
    } else if (!initialRecipientId) {
      setSelectedUserId(null);
    }
  }, [isOpen, user, initialRecipientId, loadConversations, loadThread]);

  // Clear stale typing indicators every second
  useEffect(() => {
    if (!isOpen || typingUsers.size === 0) return;
    const timer = window.setInterval(() => {
      const now = Date.now();
      setTypingUsers((prev) => {
        let changed = false;
        const next = new Map(prev);
        for (const [uid, expiresAt] of next.entries()) {
          if (expiresAt <= now) {
            next.delete(uid);
            changed = true;
          }
        }
        return changed ? next : prev;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [isOpen, typingUsers.size]);

  // Realtime SSE: instant messages, typing, read receipts & background translations
  useRealtimeEvent(
    ['chat:message', 'chat:typing', 'chat:read', 'chat:translated'],
    (ev) => {
      if (!isOpen || !user) return;

      if (ev.type === 'chat:typing') {
        const p = ev.payload as { fromUserId?: number; isTyping?: boolean };
        if (typeof p.fromUserId === 'number' && p.fromUserId !== user.id) {
          setTypingUsers((prev) => {
            const next = new Map(prev);
            if (p.isTyping) {
              next.set(p.fromUserId!, Date.now() + 4500);
            } else {
              next.delete(p.fromUserId!);
            }
            return next;
          });
        }
        return;
      }

      if (ev.type === 'chat:read') {
        const p = ev.payload as { readerId?: number; messageIds?: number[] };
        if (typeof p.readerId === 'number' && selectedUserId === p.readerId) {
          const idSet = Array.isArray(p.messageIds) ? new Set(p.messageIds) : null;
          setMessages((prev) => {
            const updated = prev.map((m) =>
              m.senderId === user.id && (!idSet || idSet.has(m.id)) ? { ...m, isRead: true } : m
            );
            threadCache.set(p.readerId!, { otherUser, messages: updated });
            return updated;
          });
        }
        return;
      }

      if (ev.type === 'chat:translated') {
        const p = ev.payload as {
          messageId?: number;
          targetLanguage?: string;
          translatedText?: string;
          sourceLanguage?: string;
        };
        if (typeof p.messageId === 'number' && p.targetLanguage && p.translatedText) {
          setMessages((prev) =>
            prev.map((m) =>
              m.id === p.messageId
                ? {
                    ...m,
                    sourceLanguage: p.sourceLanguage || m.sourceLanguage,
                    translatedText: p.targetLanguage === language ? p.translatedText! : m.translatedText,
                    translationsJson: {
                      ...(m.translationsJson ?? {}),
                      [p.targetLanguage!]: p.translatedText!,
                    },
                  }
                : m
            )
          );
        }
        return;
      }

      if (ev.type === 'chat:message') {
        const payload = ev.payload as {
          senderId?: number;
          senderName?: string;
          recipientId?: number;
          preview?: string;
          conversationId?: number;
          message?: LocalChatMessage;
        };
        const incoming = payload.message;
        if (!incoming) return;

        // Clear typing bubble as soon as message arrives
        if (incoming.senderId !== user.id) {
          setTypingUsers((prev) => {
            if (!prev.has(incoming.senderId)) return prev;
            const next = new Map(prev);
            next.delete(incoming.senderId);
            return next;
          });
        }

        const partnerId = incoming.senderId === user.id ? incoming.recipientId : incoming.senderId;

        if (selectedUserId === partnerId) {
          setMessages((prev) => {
            let next: LocalChatMessage[];
            if (prev.some((m) => m.id === incoming.id)) {
              next = prev;
            } else if (incoming.clientTempId && prev.some((m) => m.clientTempId === incoming.clientTempId)) {
              next = prev.map((m) =>
                m.clientTempId === incoming.clientTempId
                  ? { ...incoming, deliveryState: 'sent' }
                  : m
              );
            } else {
              next = [...prev, { ...incoming, deliveryState: 'sent' }];
            }
            threadCache.set(partnerId, { otherUser, messages: next });
            return next;
          });

          if (incoming.senderId === partnerId && !document.hidden) {
            markThreadRead(partnerId);
          }
        } else {
          // Update cached thread silently if present
          const cached = threadCache.get(partnerId);
          if (cached && !cached.messages.some((m) => m.id === incoming.id)) {
            threadCache.set(partnerId, {
              ...cached,
              messages: [...cached.messages, { ...incoming, deliveryState: 'sent' }],
            });
          }
        }

        // Update conversation list immediately without waiting for network refetch
        setConversations((prev) => {
          const idx = prev.findIndex((c) => c.otherUser.id === partnerId);
          if (idx === -1) {
            void loadConversations(true);
            return prev;
          }
          const updated: ChatConversationItem = {
            ...prev[idx],
            lastMessagePreview: payload.preview || incoming.originalText.slice(0, 90),
            lastMessageAt: incoming.createdAt,
            unreadCount:
              incoming.senderId === user.id || selectedUserId === partnerId
                ? 0
                : prev[idx].unreadCount + 1,
          };
          const next = [updated, ...prev.slice(0, idx), ...prev.slice(idx + 1)];
          conversationsCache = next;
          return next;
        });
      }
    },
    isOpen && Boolean(user)
  );

  // Instant scroll to latest message on open or new message
  useEffect(() => {
    const count = messages.length;
    if (count > 0) {
      const behavior: ScrollBehavior = prevMsgCountRef.current === 0 ? 'auto' : 'smooth';
      bottomRef.current?.scrollIntoView({ behavior, block: 'end' });
    }
    prevMsgCountRef.current = count;
  }, [messages.length, selectedUserId, typingUsers]);

  // Focus input on desktop when opening a thread
  useEffect(() => {
    if (selectedUserId && window.innerWidth >= 640) {
      const timer = window.setTimeout(() => inputRef.current?.focus(), 60);
      return () => window.clearTimeout(timer);
    }
    return undefined;
  }, [selectedUserId]);

  const emitTyping = useCallback(
    (isTyping: boolean) => {
      if (!user || !selectedUserId) return;
      void fetch('/api/chat/typing', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({ recipientId: selectedUserId, isTyping }),
      }).catch(() => {});
    },
    [user, selectedUserId, authHeaders]
  );

  const handleDraftChange = (value: string) => {
    setDraft(value);
    if (!selectedUserId) return;
    const now = Date.now();
    if (value.trim() && now - typingThrottleRef.current > 2000) {
      typingThrottleRef.current = now;
      emitTyping(true);
    }
    if (typingStopTimerRef.current) window.clearTimeout(typingStopTimerRef.current);
    if (value.trim()) {
      typingStopTimerRef.current = window.setTimeout(() => emitTyping(false), 2800);
    } else {
      emitTyping(false);
    }
  };

  const sendMessageText = useCallback(
    async (rawText: string, retryTempId?: string) => {
      if (!user || !selectedUserId) return;
      const text = rawText.trim();
      if (!text) return;
      setError('');

      const tempId = retryTempId || `tmp-${Date.now()}-${tempSeqRef.current++}`;
      const nowIso = new Date().toISOString();

      if (typingStopTimerRef.current) window.clearTimeout(typingStopTimerRef.current);
      emitTyping(false);

      // Optimistic append — renders instantaneously (<5ms)
      const optimistic: LocalChatMessage = {
        id: -Date.now(),
        conversationId: 0,
        senderId: user.id,
        recipientId: selectedUserId,
        originalText: text,
        sourceLanguage: language,
        translatedText: null,
        targetLanguage: language,
        translationsJson: {},
        isRead: false,
        createdAt: nowIso,
        clientTempId: tempId,
        deliveryState: 'sending',
      };

      setMessages((prev) => {
        const next = retryTempId
          ? prev.map((m) => (m.clientTempId === retryTempId ? { ...m, deliveryState: 'sending' as const } : m))
          : [...prev, optimistic];
        threadCache.set(selectedUserId, { otherUser, messages: next });
        return next;
      });

      if (!retryTempId) {
        setDraft('');
        if (inputRef.current) inputRef.current.style.height = '42px';
      }

      // Immediately bubble conversation to top locally
      setConversations((prev) => {
        const idx = prev.findIndex((c) => c.otherUser.id === selectedUserId);
        if (idx === -1) return prev;
        const updated: ChatConversationItem = {
          ...prev[idx],
          lastMessagePreview: text.length > 90 ? `${text.slice(0, 90)}...` : text,
          lastMessageAt: nowIso,
          unreadCount: 0,
        };
        const next = [updated, ...prev.slice(0, idx), ...prev.slice(idx + 1)];
        conversationsCache = next;
        return next;
      });

      try {
        const res = await fetch('/api/chat/messages', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...authHeaders() },
          body: JSON.stringify({ recipientId: selectedUserId, text, clientTempId: tempId }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.message) {
          setMessages((prev) =>
            prev.map((m) =>
              m.clientTempId === tempId ? { ...m, deliveryState: 'failed' as const } : m
            )
          );
          setError(data.error || 'Could not send message.');
          return;
        }
        const confirmed: LocalChatMessage = {
          ...data.message,
          clientTempId: tempId,
          deliveryState: 'sent',
        };
        setMessages((prev) => {
          const alreadyHasServerId = prev.some((m) => m.id === confirmed.id && m.clientTempId !== tempId);
          const next = alreadyHasServerId
            ? prev.filter((m) => m.clientTempId !== tempId)
            : prev.map((m) => (m.clientTempId === tempId ? confirmed : m));
          threadCache.set(selectedUserId, { otherUser, messages: next });
          return next;
        });
        if (!conversationsCache.some((c) => c.otherUser.id === selectedUserId)) {
          void loadConversations(true);
        }
      } catch {
        setMessages((prev) =>
          prev.map((m) =>
            m.clientTempId === tempId ? { ...m, deliveryState: 'failed' as const } : m
          )
        );
      }
    },
    [user, selectedUserId, language, authHeaders, emitTyping, otherUser, loadConversations]
  );

  const handleSend = (e: React.FormEvent) => {
    e.preventDefault();
    void sendMessageText(draft);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      if (draft.trim()) void sendMessageText(draft);
    }
  };

  const handleToggleAutoTranslate = async () => {
    if (!user) return;
    const nextVal = !(user.autoTranslateChat !== false);
    try {
      const res = await fetch('/api/chat/settings', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({ autoTranslateChat: nextVal }),
      });
      const data = await res.json();
      if (res.ok && data.user) updateUser(data.user);
    } catch {
      // ignore
    }
  };

  const handleTranslateMessage = async (msg: LocalChatMessage) => {
    if (translatingId === msg.id || msg.id < 0) return;
    setTranslatingId(msg.id);
    setError('');
    try {
      const res = await fetch(`/api/chat/messages/${msg.id}/translate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({ targetLanguage: language }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Translation unavailable right now.');
        return;
      }
      setMessages((prev) =>
        prev.map((m) =>
          m.id === msg.id
            ? {
                ...m,
                translatedText: data.translatedText,
                sourceLanguage: data.detectedSourceLanguage || m.sourceLanguage,
                translationsJson: {
                  ...(m.translationsJson ?? {}),
                  [language]: data.translatedText,
                },
              }
            : m
        )
      );
      setShowOriginalIds((prev) => {
        const next = new Set(prev);
        next.delete(msg.id);
        return next;
      });
    } catch {
      setError('Could not translate message.');
    } finally {
      setTranslatingId(null);
    }
  };

  const filteredConversations = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return conversations;
    return conversations.filter((c) => {
      const name = formatDisplayName(c.otherUser.fullName).toLowerCase();
      return name.includes(q) || (c.lastMessagePreview || '').toLowerCase().includes(q);
    });
  }, [conversations, searchQuery]);

  if (!isOpen || !user) return null;

  const autoTranslate = user.autoTranslateChat !== false;
  const partnerIsTyping = selectedUserId ? typingUsers.has(selectedUserId) : false;

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/55 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={t('chat.title', 'Chats')}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="bg-white w-full sm:max-w-4xl h-[92dvh] sm:h-[660px] rounded-t-2xl sm:rounded-2xl border border-[#E5EAF1] shadow-2xl flex flex-col overflow-hidden"
      >
        {/* Top Bar */}
        <div className="px-4 py-3 bg-[#14213D] text-white flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-full bg-[#1877F2] flex items-center justify-center shrink-0">
              <MessageSquare className="w-4 h-4 text-white" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm sm:text-base font-bold leading-tight truncate">
                {t('chat.title', 'BLUEYAD Chat')}
              </h2>
              <p className="text-[11px] text-blue-200 truncate">
                Instant messages · {LANGUAGE_LABELS[language] || 'English'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleToggleAutoTranslate}
              className={`min-h-[32px] px-2.5 rounded-lg text-[11px] font-semibold border inline-flex items-center gap-1.5 transition-colors ${
                autoTranslate
                  ? 'bg-[#1877F2]/30 border-[#60A5FA]/50 text-white'
                  : 'bg-white/10 border-white/20 text-slate-200 hover:bg-white/20'
              }`}
              title="Automatically translate incoming messages into your language"
            >
              <Sparkles className="w-3 h-3" aria-hidden="true" />
              <span className="hidden sm:inline">Auto-translate</span>
              <span>{autoTranslate ? 'ON' : 'OFF'}</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close chat"
              className="min-h-[36px] min-w-[36px] rounded-lg text-slate-200 hover:text-white hover:bg-white/10 flex items-center justify-center"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Main Split View (WhatsApp mobile single-pane / desktop split-pane) */}
        <div className="flex-1 min-h-0 flex sm:grid sm:grid-cols-12">
          {/* Conversation List */}
          <aside
            className={`${
              selectedUserId ? 'hidden sm:flex' : 'flex'
            } flex-col w-full sm:col-span-4 border-r border-[#E5EAF1] bg-white min-h-0`}
          >
            {/* Search Box */}
            <div className="p-2.5 border-b border-[#E5EAF1] bg-[#F7F9FC]">
              <label className="relative flex items-center">
                <Search className="w-3.5 h-3.5 text-[#64748B] absolute left-3 pointer-events-none" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search chats..."
                  className="w-full min-h-[36px] pl-8 pr-3 rounded-lg bg-white border border-[#E5EAF1] text-xs text-[#14213D] focus:outline-none focus:ring-2 focus:ring-[#1877F2]"
                />
              </label>
            </div>

            <div className="flex-1 overflow-y-auto scroll-smooth-touch">
              {loadingList && conversations.length === 0 ? (
                <div className="p-3 space-y-3">
                  {[1, 2, 3, 4].map((i) => (
                    <div key={i} className="flex items-center gap-3 p-1.5">
                      <div className="w-11 h-11 rounded-full blueyad-shimmer shrink-0" />
                      <div className="flex-1 space-y-2">
                        <div className="h-3 w-2/3 rounded blueyad-shimmer" />
                        <div className="h-2.5 w-4/5 rounded blueyad-shimmer" />
                      </div>
                    </div>
                  ))}
                </div>
              ) : filteredConversations.length === 0 ? (
                <div className="p-6 text-center text-xs text-[#64748B] leading-relaxed">
                  {searchQuery
                    ? 'No matching chats found.'
                    : t(
                        'chat.empty',
                        'No conversations yet. Tap Message on any member profile or listing to start chatting.'
                      )}
                </div>
              ) : (
                <div className="divide-y divide-[#F1F5F9]">
                  {filteredConversations.map((c) => {
                    const active = selectedUserId === c.otherUser.id;
                    const isTyping = typingUsers.has(c.otherUser.id);
                    const cleanName = formatDisplayName(c.otherUser.fullName);
                    return (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => {
                          prevMsgCountRef.current = 0;
                          setSelectedUserId(c.otherUser.id);
                          void loadThread(c.otherUser.id);
                        }}
                        className={`w-full px-3.5 py-3 text-left flex items-center gap-3 transition-colors ${
                          active ? 'bg-[#EAF3FF]' : 'hover:bg-[#F7F9FC]'
                        }`}
                      >
                        <AvatarCircle src={c.otherUser.avatar} name={cleanName} />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[13px] font-bold text-[#14213D] truncate inline-flex items-center gap-1">
                              {cleanName}
                              {c.otherUser.isVerified && (
                                <BadgeCheck className="w-3.5 h-3.5 text-[#1877F2] shrink-0" />
                              )}
                            </span>
                            <span
                              className={`text-[10px] tabular-nums shrink-0 ${
                                c.unreadCount > 0
                                  ? 'text-[#1877F2] font-bold'
                                  : 'text-[#64748B]'
                              }`}
                            >
                              {formatConvTime(c.lastMessageAt)}
                            </span>
                          </div>
                          <div className="flex items-center justify-between gap-2 mt-0.5">
                            <p
                              className={`text-xs truncate ${
                                isTyping
                                  ? 'text-emerald-600 font-semibold italic'
                                  : c.unreadCount > 0
                                    ? 'text-[#14213D] font-semibold'
                                    : 'text-[#64748B]'
                              }`}
                            >
                              {isTyping ? 'typing...' : c.lastMessagePreview}
                            </p>
                            {c.unreadCount > 0 && (
                              <span className="min-w-[19px] h-[19px] px-1.5 rounded-full bg-[#1877F2] text-white text-[10px] font-bold flex items-center justify-center tabular-nums shrink-0">
                                {c.unreadCount}
                              </span>
                            )}
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </aside>

          {/* Active Thread */}
          <div
            className={`${
              selectedUserId ? 'flex' : 'hidden sm:flex'
            } flex-col flex-1 sm:col-span-8 min-h-0 wa-chat-bg`}
          >
            {selectedUserId ? (
              <>
                {/* Thread Header */}
                <div className="px-3 sm:px-4 py-2.5 bg-white border-b border-[#E5EAF1] flex items-center gap-2.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => setSelectedUserId(null)}
                    aria-label="Back to chats"
                    className="sm:hidden min-h-[36px] min-w-[36px] rounded-lg hover:bg-[#F7F9FC] text-[#14213D] flex items-center justify-center shrink-0"
                  >
                    <ArrowLeft className="w-5 h-5" />
                  </button>
                  {otherUser ? (
                    <div className="flex items-center gap-2.5 min-w-0 flex-1">
                      <AvatarCircle
                        src={otherUser.avatar}
                        name={otherUser.fullName}
                        size="sm"
                      />
                      <div className="min-w-0">
                        <div className="flex items-center gap-1">
                          <span className="text-sm font-bold text-[#14213D] truncate">
                            {formatDisplayName(otherUser.fullName)}
                          </span>
                          {otherUser.isVerified && (
                            <BadgeCheck className="w-3.5 h-3.5 text-[#1877F2] shrink-0" />
                          )}
                        </div>
                        <p
                          className={`text-[11px] leading-tight truncate ${
                            partnerIsTyping ? 'text-emerald-600 font-semibold' : 'text-[#64748B]'
                          }`}
                        >
                          {partnerIsTyping
                            ? 'typing...'
                            : [otherUser.city, otherUser.country].filter(Boolean).join(', ')}
                        </p>
                      </div>
                    </div>
                  ) : (
                    <div className="flex items-center gap-2.5">
                      <div className="w-9 h-9 rounded-full blueyad-shimmer" />
                      <div className="h-3.5 w-28 rounded blueyad-shimmer" />
                    </div>
                  )}
                </div>

                {error && (
                  <div className="mx-3 mt-2 px-3 py-2 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700 flex items-center justify-between gap-2 shrink-0">
                    <span>{error}</span>
                    <button
                      type="button"
                      onClick={() => setError('')}
                      aria-label="Dismiss error"
                      className="text-red-500 hover:text-red-800"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}

                {/* Messages Stream */}
                <div className="flex-1 overflow-y-auto scroll-smooth-touch px-3 sm:px-4 py-3 space-y-1.5">
                  {loadingThread && messages.length === 0 ? (
                    <div className="space-y-3 py-4">
                      <div className="h-10 w-2/3 rounded-2xl rounded-tl-sm blueyad-shimmer" />
                      <div className="h-12 w-1/2 rounded-2xl rounded-tr-sm ml-auto blueyad-shimmer" />
                      <div className="h-10 w-3/5 rounded-2xl rounded-tl-sm blueyad-shimmer" />
                    </div>
                  ) : messages.length === 0 ? (
                    <div className="h-full flex items-center justify-center p-6">
                      <div className="bg-white/90 border border-[#E5EAF1] rounded-xl px-4 py-3 text-center text-xs text-[#64748B] max-w-xs shadow-2xs">
                        Say hello! Messages arrive instantly and support quick translation.
                      </div>
                    </div>
                  ) : (
                    messages.map((msg, idx) => {
                      const isMine = msg.senderId === user.id;
                      const prev = idx > 0 ? messages[idx - 1] : null;
                      const showDatePill =
                        !prev || formatDateLabel(prev.createdAt) !== formatDateLabel(msg.createdAt);
                      const isFirstInGroup = !prev || prev.senderId !== msg.senderId || showDatePill;
                      const translated =
                        msg.translationsJson?.[language] ??
                        (msg.targetLanguage === language ? msg.translatedText : null);
                      const showingOrig = showOriginalIds.has(msg.id);
                      const showTranslatedText =
                        Boolean(translated) && !showingOrig && (autoTranslate || !isMine);

                      return (
                        <div key={msg.clientTempId || msg.id}>
                          {showDatePill && (
                            <div className="flex justify-center my-2.5">
                              <span className="px-3 py-1 rounded-full bg-white/90 border border-[#E5EAF1] text-[10px] font-semibold text-[#64748B] shadow-2xs">
                                {formatDateLabel(msg.createdAt)}
                              </span>
                            </div>
                          )}

                          <div
                            className={`flex ${isMine ? 'justify-end' : 'justify-start'} ${
                              isFirstInGroup ? 'mt-2' : 'mt-0.5'
                            } wa-bubble-in`}
                          >
                            <div
                              className={`max-w-[82%] sm:max-w-[74%] px-3 py-2 text-[13.5px] leading-snug shadow-2xs ${
                                isMine
                                  ? `bg-[#1877F2] text-white rounded-2xl ${
                                      isFirstInGroup ? 'rounded-tr-sm' : ''
                                    }`
                                  : `bg-white border border-[#E5EAF1] text-[#14213D] rounded-2xl ${
                                      isFirstInGroup ? 'rounded-tl-sm' : ''
                                    }`
                              } ${msg.deliveryState === 'failed' ? 'ring-2 ring-red-400' : ''}`}
                            >
                              <p className="whitespace-pre-wrap break-words">
                                <LinkifiedText
                                  text={showTranslatedText ? (translated ?? '') : msg.originalText}
                                  variant={isMine ? 'onPrimary' : 'default'}
                                />
                              </p>

                              <div
                                className={`mt-1 flex items-center justify-end gap-1.5 text-[10px] ${
                                  isMine ? 'text-blue-100' : 'text-[#64748B]'
                                }`}
                              >
                                {showTranslatedText && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setShowOriginalIds((prevSet) => new Set([...prevSet, msg.id]))
                                    }
                                    className="underline font-semibold mr-auto"
                                  >
                                    {t('action.view_original', 'Original')}
                                  </button>
                                )}
                                {!isMine &&
                                  !showTranslatedText &&
                                  msg.sourceLanguage !== language &&
                                  msg.id > 0 && (
                                    <button
                                      type="button"
                                      disabled={translatingId === msg.id}
                                      onClick={() => handleTranslateMessage(msg)}
                                      className="inline-flex items-center gap-0.5 underline font-semibold mr-auto"
                                    >
                                      <Languages className="w-2.5 h-2.5" />
                                      {translatingId === msg.id
                                        ? '...'
                                        : translated
                                          ? LANGUAGE_LABELS[language] || language
                                          : t('action.translate', 'Translate')}
                                    </button>
                                  )}

                                <span className="tabular-nums">
                                  {formatMessageTime(msg.createdAt)}
                                </span>

                                {isMine && (
                                  <span className="inline-flex items-center" aria-label={msg.deliveryState === 'sending' ? 'Sending' : msg.deliveryState === 'failed' ? 'Failed' : msg.isRead ? 'Read' : 'Sent'}>
                                    {msg.deliveryState === 'sending' ? (
                                      <Clock className="w-3 h-3 opacity-80" />
                                    ) : msg.deliveryState === 'failed' ? (
                                      <AlertCircle className="w-3 h-3 text-red-200" />
                                    ) : msg.isRead ? (
                                      <CheckCheck className="w-3.5 h-3.5 text-[#BAE6FD]" />
                                    ) : (
                                      <Check className="w-3.5 h-3.5 opacity-90" />
                                    )}
                                  </span>
                                )}
                              </div>

                              {msg.deliveryState === 'failed' && msg.clientTempId && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    void sendMessageText(msg.originalText, msg.clientTempId!)
                                  }
                                  className="mt-1 inline-flex items-center gap-1 text-[10px] font-bold text-red-100 underline"
                                >
                                  <RotateCcw className="w-2.5 h-2.5" />
                                  Tap to retry
                                </button>
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    })
                  )}

                  {/* Live Animated Typing Bubble */}
                  {partnerIsTyping && (
                    <div className="flex justify-start mt-2 wa-bubble-in">
                      <div className="bg-white border border-[#E5EAF1] rounded-2xl rounded-tl-sm px-3.5 py-2.5 inline-flex items-center gap-1 shadow-2xs">
                        <span className="w-1.5 h-1.5 rounded-full bg-[#64748B] wa-typing-dot" />
                        <span
                          className="w-1.5 h-1.5 rounded-full bg-[#64748B] wa-typing-dot"
                          style={{ animationDelay: '0.16s' }}
                        />
                        <span
                          className="w-1.5 h-1.5 rounded-full bg-[#64748B] wa-typing-dot"
                          style={{ animationDelay: '0.32s' }}
                        />
                      </div>
                    </div>
                  )}

                  <div ref={bottomRef} />
                </div>

                {/* Compose Bar */}
                <form
                  onSubmit={handleSend}
                  className="px-2.5 sm:px-3 py-2.5 bg-[#F7F9FC] border-t border-[#E5EAF1] flex items-end gap-2 shrink-0 pb-safe"
                >
                  <textarea
                    ref={inputRef}
                    rows={1}
                    value={draft}
                    onChange={(e) => {
                      handleDraftChange(e.target.value);
                      e.target.style.height = '42px';
                      e.target.style.height = `${Math.min(e.target.scrollHeight, 112)}px`;
                    }}
                    onKeyDown={handleKeyDown}
                    placeholder={t('chat.placeholder', 'Type a message...')}
                    maxLength={2000}
                    className="flex-1 min-h-[42px] max-h-[112px] py-2.5 px-4 rounded-3xl bg-white border border-[#E5EAF1] text-sm text-[#14213D] resize-none leading-snug focus:outline-none focus:ring-2 focus:ring-[#1877F2]"
                  />
                  <button
                    type="submit"
                    disabled={!draft.trim()}
                    aria-label={t('action.send', 'Send')}
                    className="w-11 h-11 rounded-full bg-[#1877F2] hover:bg-[#1455B8] text-white flex items-center justify-center shrink-0 shadow-sm transition-transform active:scale-95 disabled:opacity-45 disabled:active:scale-100"
                  >
                    <Send className="w-4 h-4 translate-x-[-1px]" />
                  </button>
                </form>
              </>
            ) : (
              <div className="flex-1 flex items-center justify-center p-6">
                <div className="text-center space-y-2 max-w-xs bg-white/90 border border-[#E5EAF1] rounded-2xl p-6 shadow-2xs">
                  <div className="w-12 h-12 rounded-full bg-[#EAF3FF] text-[#1877F2] flex items-center justify-center mx-auto">
                    <MessageSquare className="w-6 h-6" />
                  </div>
                  <h3 className="text-sm font-bold text-[#14213D]">BLUEYAD Fast Chat</h3>
                  <p className="text-xs text-[#64748B]">
                    Select a conversation on the left or tap Message on any member profile to start chatting in real time.
                  </p>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
