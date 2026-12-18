import { useCallback, useEffect, useRef, useState } from 'react';
import {
  BadgeCheck,
  Languages,
  MessageSquare,
  Send,
  Sparkles,
  User as UserIcon,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useRealtimeEvent } from '../hooks/useRealtimeAndPWA';
import { LANGUAGE_LABELS } from '../i18n/translations';
import type { ChatConversationItem, ChatMessageItem } from '../types';
import { resolveThumbUrl } from '../utils/assetResolver';
import { formatTimeAgo } from '../utils/whatsapp';

interface ChatModalProps {
  isOpen: boolean;
  initialRecipientId?: number | null;
  onClose: () => void;
}

export function ChatModal({ isOpen, initialRecipientId = null, onClose }: ChatModalProps) {
  const { user, authHeaders, updateUser, language, t, refreshChatUnread } = useAuth();
  const [conversations, setConversations] = useState<ChatConversationItem[]>([]);
  const [selectedUserId, setSelectedUserId] = useState<number | null>(initialRecipientId);
  const [otherUser, setOtherUser] = useState<ChatConversationItem['otherUser'] | null>(null);
  const [messages, setMessages] = useState<ChatMessageItem[]>([]);
  const [loadingList, setLoadingList] = useState(false);
  const [loadingThread, setLoadingThread] = useState(false);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [showOriginalIds, setShowOriginalIds] = useState<Set<number>>(new Set());
  const [translatingId, setTranslatingId] = useState<number | null>(null);
  const bottomRef = useRef<HTMLDivElement>(null);

  const loadConversations = useCallback(async () => {
    if (!user) return;
    setLoadingList(true);
    try {
      const res = await fetch('/api/chat/conversations', { headers: authHeaders() });
      if (!res.ok) return;
      const data = await res.json();
      setConversations(data.conversations ?? []);
    } finally {
      setLoadingList(false);
    }
  }, [user, authHeaders]);

  const loadThread = useCallback(
    async (otherId: number) => {
      if (!user) return;
      setLoadingThread(true);
      setError('');
      try {
        const res = await fetch(`/api/chat/messages/${otherId}`, { headers: authHeaders() });
        const data = await res.json();
        if (!res.ok) {
          setError(data.error || 'Could not load conversation.');
          return;
        }
        setOtherUser(data.otherUser ?? null);
        setMessages(data.messages ?? []);
        refreshChatUnread();
        loadConversations();
      } catch {
        setError('Unable to reach messaging server.');
      } finally {
        setLoadingThread(false);
      }
    },
    [user, authHeaders, refreshChatUnread, loadConversations]
  );

  useEffect(() => {
    if (!isOpen || !user) return;
    loadConversations();
    if (initialRecipientId && initialRecipientId !== user.id) {
      setSelectedUserId(initialRecipientId);
      loadThread(initialRecipientId);
    }
  }, [isOpen, user, initialRecipientId, loadConversations, loadThread]);

  useRealtimeEvent(
    ['chat:message'],
    (ev) => {
      if (!isOpen || !user) return;
      const payload = ev.payload as {
        senderId?: number;
        recipientId?: number;
        message?: ChatMessageItem;
      };
      const incoming = payload.message;
      if (incoming && selectedUserId) {
        const belongsToActiveThread =
          (incoming.senderId === selectedUserId && incoming.recipientId === user.id) ||
          (incoming.senderId === user.id && incoming.recipientId === selectedUserId);
        if (belongsToActiveThread) {
          setMessages((prev) =>
            prev.some((m) => m.id === incoming.id) ? prev : [...prev, incoming]
          );
          if (incoming.senderId === selectedUserId) {
            refreshChatUnread();
          }
        }
      }
      void loadConversations();
    },
    isOpen && Boolean(user)
  );

  useEffect(() => {
    if (!isOpen || !user || !selectedUserId) return;
    const interval = window.setInterval(() => {
      if (document.hidden) return;
      fetch(`/api/chat/messages/${selectedUserId}`, { headers: authHeaders() })
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => {
          if (d?.messages) {
            setMessages(d.messages);
            refreshChatUnread();
          }
        })
        .catch(() => {});
    }, 30_000);
    return () => window.clearInterval(interval);
  }, [isOpen, user, selectedUserId, authHeaders, refreshChatUnread]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length]);

  if (!isOpen || !user) return null;

  const autoTranslate = user.autoTranslateChat !== false;

  const handleToggleAutoTranslate = async () => {
    const nextVal = !autoTranslate;
    try {
      const res = await fetch('/api/chat/settings', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({ autoTranslateChat: nextVal }),
      });
      const data = await res.json();
      if (res.ok && data.user) {
        updateUser(data.user);
      }
    } catch {
      // ignore
    }
  };

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedUserId || !draft.trim() || sending) return;
    setSending(true);
    setError('');
    try {
      const res = await fetch('/api/chat/messages', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({ recipientId: selectedUserId, text: draft.trim() }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Could not send message.');
        return;
      }
      setDraft('');
      if (data.message) {
        setMessages((prev) => [...prev, data.message]);
      }
      loadConversations();
    } catch {
      setError('Network error sending message.');
    } finally {
      setSending(false);
    }
  };

  const handleTranslateMessage = async (msg: ChatMessageItem) => {
    if (translatingId === msg.id) return;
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

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/55 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={t('chat.title', 'Private Messages')}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="bg-white w-full sm:max-w-3xl h-[88vh] sm:h-[620px] rounded-t-2xl sm:rounded-2xl border border-[#E5EAF1] flex flex-col overflow-hidden"
      >
        {/* Header */}
        <div className="px-4 sm:px-5 py-3 border-b border-[#E5EAF1] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <MessageSquare className="w-5 h-5 text-[#1877F2]" />
            <div>
              <h2 className="text-sm sm:text-base font-bold text-[#14213D]">
                {t('chat.title', 'Private Messages')}
              </h2>
              <p className="text-[11px] text-[#64748B]">
                Your language: <strong>{LANGUAGE_LABELS[language] || 'English'}</strong>
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleToggleAutoTranslate}
              className={`min-h-[34px] px-2.5 rounded-lg text-[11px] font-semibold border inline-flex items-center gap-1.5 transition-colors ${
                autoTranslate
                  ? 'bg-[#EAF3FF] border-[#CFE2FF] text-[#1455B8]'
                  : 'bg-[#F7F9FC] border-[#E5EAF1] text-[#64748B]'
              }`}
              title="Automatically translate incoming private messages into your chosen language"
            >
              <Sparkles className="w-3.5 h-3.5" />
              Auto-translate: {autoTranslate ? 'ON' : 'OFF'}
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close chat"
              className="min-h-[38px] min-w-[38px] rounded-lg text-[#64748B] hover:text-[#14213D] hover:bg-[#F7F9FC] flex items-center justify-center"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 min-h-0 grid grid-cols-1 sm:grid-cols-12">
          {/* Conversation List */}
          <aside className="sm:col-span-4 border-b sm:border-b-0 sm:border-r border-[#E5EAF1] overflow-y-auto bg-[#F7F9FC] max-h-44 sm:max-h-none">
            {loadingList && conversations.length === 0 ? (
              <div className="p-4 text-xs text-[#64748B]">Loading conversations...</div>
            ) : conversations.length === 0 && !selectedUserId ? (
              <div className="p-5 text-xs text-[#64748B] leading-relaxed">
                {t(
                  'chat.empty',
                  'No conversations yet. Visit any member profile or click Message to start chatting.'
                )}
              </div>
            ) : (
              <div className="divide-y divide-[#E5EAF1]">
                {conversations.map((c) => {
                  const active = selectedUserId === c.otherUser.id;
                  return (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => {
                        setSelectedUserId(c.otherUser.id);
                        loadThread(c.otherUser.id);
                      }}
                      className={`w-full p-3 text-left flex items-center gap-2.5 transition-colors ${
                        active ? 'bg-[#EAF3FF]' : 'hover:bg-white'
                      }`}
                    >
                      {c.otherUser.avatar ? (
                        <img
                          src={resolveThumbUrl(c.otherUser.avatar, 160)}
                          alt={c.otherUser.fullName}
                          loading="lazy"
                          decoding="async"
                          className="w-9 h-9 rounded-full object-contain bg-white border border-[#E5EAF1] shrink-0"
                        />
                      ) : (
                        <div className="w-9 h-9 rounded-full bg-white border border-[#E5EAF1] flex items-center justify-center text-[#1877F2] shrink-0">
                          <UserIcon className="w-4 h-4" />
                        </div>
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-1">
                          <span className="text-xs font-bold text-[#14213D] truncate inline-flex items-center gap-1">
                            {c.otherUser.fullName}
                            {c.otherUser.isVerified && (
                              <BadgeCheck className="w-3 h-3 text-[#1877F2] shrink-0" />
                            )}
                          </span>
                          {c.unreadCount > 0 && (
                            <span className="px-1.5 py-0.5 rounded-full bg-[#1877F2] text-white text-[10px] font-bold">
                              {c.unreadCount}
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-[#64748B] truncate">{c.lastMessagePreview}</p>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </aside>

          {/* Active Thread */}
          <div className="sm:col-span-8 flex flex-col min-h-0 bg-white">
            {selectedUserId ? (
              <>
                {/* Partner Bar */}
                {otherUser && (
                  <div className="px-4 py-2.5 border-b border-[#E5EAF1] flex items-center justify-between gap-2 bg-[#F7F9FC]/60">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="text-xs font-bold text-[#14213D] truncate inline-flex items-center gap-1">
                        {otherUser.fullName}
                        {otherUser.isVerified && (
                          <BadgeCheck className="w-3.5 h-3.5 text-[#1877F2]" />
                        )}
                      </span>
                      <span className="text-[11px] text-[#64748B] truncate">
                        · {otherUser.city}, {otherUser.country}
                      </span>
                    </div>
                  </div>
                )}

                {error && (
                  <div className="mx-4 mt-2 p-2.5 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
                    {error}
                  </div>
                )}

                {/* Messages Stream */}
                <div className="flex-1 overflow-y-auto p-4 space-y-3">
                  {loadingThread ? (
                    <p className="text-xs text-[#64748B]">Loading messages...</p>
                  ) : messages.length === 0 ? (
                    <div className="py-12 text-center text-xs text-[#64748B]">
                      Say hello! Messages automatically preserve original text and support translation.
                    </div>
                  ) : (
                    messages.map((msg) => {
                      const isMine = msg.senderId === user.id;
                      const translated =
                        msg.translationsJson?.[language] ??
                        (msg.targetLanguage === language ? msg.translatedText : null);
                      const showingOrig = showOriginalIds.has(msg.id);
                      const showTranslatedText =
                        Boolean(translated) && !showingOrig && (autoTranslate || !isMine);

                      return (
                        <div
                          key={msg.id}
                          className={`flex flex-col ${isMine ? 'items-end' : 'items-start'}`}
                        >
                          <div
                            className={`max-w-[82%] rounded-2xl px-3.5 py-2.5 text-sm leading-relaxed ${
                              isMine
                                ? 'bg-[#1877F2] text-white'
                                : 'bg-[#F7F9FC] border border-[#E5EAF1] text-[#14213D]'
                            }`}
                          >
                            <p className="whitespace-pre-line">
                              {showTranslatedText ? translated : msg.originalText}
                            </p>

                            <div
                              className={`mt-1.5 flex items-center gap-2 text-[10px] ${
                                isMine ? 'text-blue-100' : 'text-[#64748B]'
                              }`}
                            >
                              <span>{formatTimeAgo(msg.createdAt)}</span>
                              {showTranslatedText && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setShowOriginalIds((prev) => new Set([...prev, msg.id]))
                                  }
                                  className="underline font-semibold"
                                >
                                  {t('action.view_original', 'View Original')}
                                </button>
                              )}
                              {!isMine && !showTranslatedText && msg.sourceLanguage !== language && (
                                <button
                                  type="button"
                                  disabled={translatingId === msg.id}
                                  onClick={() => handleTranslateMessage(msg)}
                                  className="inline-flex items-center gap-1 underline font-semibold"
                                >
                                  <Languages className="w-3 h-3" />
                                  {translatingId === msg.id
                                    ? t('action.translating', 'Translating...')
                                    : translated
                                      ? `View ${LANGUAGE_LABELS[language] || language}`
                                      : t('action.translate', 'Translate')}
                                </button>
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    })
                  )}
                  <div ref={bottomRef} />
                </div>

                {/* Compose Form */}
                <form
                  onSubmit={handleSend}
                  className="p-3 border-t border-[#E5EAF1] flex items-center gap-2 bg-white"
                >
                  <input
                    type="text"
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                    placeholder={t('chat.placeholder', 'Type a message in your language...')}
                    maxLength={2000}
                    className="flex-1 min-h-[42px] px-3.5 rounded-xl bg-[#F7F9FC] border border-[#E5EAF1] text-sm text-[#14213D] focus:outline-none focus:ring-2 focus:ring-[#1877F2]"
                  />
                  <button
                    type="submit"
                    disabled={sending || !draft.trim()}
                    className="min-h-[42px] px-4 rounded-xl bg-[#1877F2] hover:bg-[#1455B8] text-white text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-50"
                  >
                    <Send className="w-3.5 h-3.5" />
                    {t('action.send', 'Send')}
                  </button>
                </form>
              </>
            ) : (
              <div className="flex-1 flex items-center justify-center p-6 text-center text-xs text-[#64748B]">
                Select a conversation on the left or click Message on any member profile.
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
