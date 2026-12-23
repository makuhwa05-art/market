import { useEffect, useRef, useState } from 'react';
import { Bell, Camera, CheckCheck, Trash2 } from 'lucide-react';
import type { NotificationItem } from '../types';
import { formatTimeAgo } from '../utils/whatsapp';

interface NotificationBellProps {
  notifications: NotificationItem[];
  unreadCount: number;
  onMarkOneRead: (id: number) => Promise<void>;
  onMarkAllRead: () => Promise<void>;
  onClearRead: () => Promise<number>;
  onOpenAll: () => void;
  onUploadPhotoClick?: () => void;
}

export function NotificationBell({
  notifications,
  unreadCount,
  onMarkOneRead,
  onMarkAllRead,
  onClearRead,
  onOpenAll,
  onUploadPhotoClick,
}: NotificationBellProps) {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<'all' | 'unread'>('all');
  const [busy, setBusy] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const handleOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleKey);
    };
  }, [open]);

  const readCount = notifications.filter((n) => n.isRead).length;
  const visible =
    tab === 'unread' ? notifications.filter((n) => !n.isRead) : notifications;

  const handleMarkAll = async () => {
    if (busy || unreadCount === 0) return;
    setBusy(true);
    try {
      await onMarkAllRead();
    } finally {
      setBusy(false);
    }
  };

  const handleClearRead = async () => {
    if (busy || readCount === 0) return;
    setBusy(true);
    try {
      await onClearRead();
    } finally {
      setBusy(false);
    }
  };

  const handleItemClick = async (n: NotificationItem) => {
    if (!n.isRead) {
      await onMarkOneRead(n.id);
    }
    if (n.category === 'profile_reminder' && onUploadPhotoClick) {
      setOpen(false);
      onUploadPhotoClick();
    }
  };

  return (
    <div className="relative shrink-0" ref={containerRef}>
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-expanded={open}
        aria-label={
          unreadCount > 0 ? `Notifications (${unreadCount} unread)` : 'Notifications'
        }
        title="Notifications"
        className={`relative min-h-[40px] min-w-[40px] px-2 inline-flex items-center justify-center rounded-full border transition-colors ${
          open
            ? 'bg-[#EAF3FF] border-[#CFE2FF] text-[#1877F2]'
            : 'bg-[#F0F2F5] border-transparent hover:bg-[#E4E6EB] text-[#14213D]'
        }`}
      >
        <Bell className="w-[18px] h-[18px]" aria-hidden="true" />
        {unreadCount > 0 && (
          <span
            data-testid="unread-notification-badge"
            className="absolute -top-1 -right-1 min-w-[19px] h-[19px] px-1 rounded-full bg-[#E41E3F] text-white text-[10px] font-extrabold leading-none flex items-center justify-center tabular-nums shadow-xs ring-2 ring-white"
          >
            {unreadCount > 99 ? '99+' : unreadCount}
          </span>
        )}
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Notifications panel"
          className="fixed sm:absolute left-2 right-2 sm:left-auto sm:right-0 top-[60px] sm:top-auto sm:mt-2 w-auto sm:w-[360px] max-h-[75vh] sm:max-h-[500px] bg-white border border-[#E5EAF1] rounded-2xl shadow-2xl z-50 flex flex-col overflow-hidden"
        >
          {/* Header */}
          <div className="px-4 pt-3.5 pb-2.5 border-b border-[#E5EAF1] space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <h2 className="text-base font-extrabold text-[#14213D]">Notifications</h2>
                {unreadCount > 0 && (
                  <span className="min-w-[20px] h-5 px-1.5 rounded-full bg-[#E41E3F] text-white text-[10px] font-extrabold inline-flex items-center justify-center tabular-nums">
                    {unreadCount}
                  </span>
                )}
              </div>
              <div className="flex items-center gap-2">
                {unreadCount > 0 && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={handleMarkAll}
                    className="text-[11px] font-semibold text-[#1877F2] hover:underline inline-flex items-center gap-1 disabled:opacity-50"
                  >
                    <CheckCheck className="w-3.5 h-3.5" aria-hidden="true" />
                    Read all
                  </button>
                )}
                {readCount > 0 && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={handleClearRead}
                    className="text-[11px] font-semibold text-red-600 hover:underline inline-flex items-center gap-1 disabled:opacity-50"
                  >
                    <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                    Clear read
                  </button>
                )}
              </div>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setTab('all')}
                className={`h-7 px-3 rounded-full text-xs font-semibold transition-colors ${
                  tab === 'all'
                    ? 'bg-[#EAF3FF] text-[#1877F2]'
                    : 'text-[#64748B] hover:bg-[#F7F9FC]'
                }`}
              >
                All ({notifications.length})
              </button>
              <button
                type="button"
                onClick={() => setTab('unread')}
                className={`h-7 px-3 rounded-full text-xs font-semibold transition-colors ${
                  tab === 'unread'
                    ? 'bg-[#EAF3FF] text-[#1877F2]'
                    : 'text-[#64748B] hover:bg-[#F7F9FC]'
                }`}
              >
                Unread ({unreadCount})
              </button>
            </div>
          </div>

          {/* Notification Items */}
          <div className="overflow-y-auto flex-1 divide-y divide-[#F1F5F9]">
            {visible.length === 0 ? (
              <div className="px-6 py-10 text-center space-y-1.5">
                <Bell className="w-8 h-8 text-[#CBD5E1] mx-auto" aria-hidden="true" />
                <p className="text-sm font-semibold text-[#14213D]">
                  {tab === 'unread' ? 'No unread notifications' : 'No notifications yet'}
                </p>
                <p className="text-xs text-[#64748B]">
                  {tab === 'unread'
                    ? "You're all caught up."
                    : 'Updates about your posts, account, and messages appear here.'}
                </p>
              </div>
            ) : (
              visible.map((n) => (
                <button
                  key={n.id}
                  type="button"
                  onClick={() => void handleItemClick(n)}
                  className={`w-full px-4 py-3 text-left flex items-start gap-3 transition-colors ${
                    n.isRead ? 'bg-white hover:bg-[#F7F9FC]' : 'bg-[#EAF3FF]/65 hover:bg-[#EAF3FF]'
                  }`}
                >
                  <div
                    className={`w-9 h-9 rounded-full flex items-center justify-center shrink-0 mt-0.5 ${
                      n.category === 'profile_reminder'
                        ? 'bg-amber-100 text-amber-700'
                        : n.isRead
                          ? 'bg-[#F1F5F9] text-[#64748B]'
                          : 'bg-[#1877F2] text-white'
                    }`}
                  >
                    {n.category === 'profile_reminder' ? (
                      <Camera className="w-4 h-4" aria-hidden="true" />
                    ) : (
                      <Bell className="w-4 h-4" aria-hidden="true" />
                    )}
                  </div>
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex items-start justify-between gap-2">
                      <p className="text-xs font-bold text-[#14213D] leading-snug">{n.title}</p>
                      {!n.isRead && (
                        <span
                          aria-label="Unread"
                          className="w-2.5 h-2.5 rounded-full bg-[#E41E3F] shrink-0 mt-1"
                        />
                      )}
                    </div>
                    <p className="text-xs text-[#475569] leading-relaxed line-clamp-2">{n.message}</p>
                    <p
                      className={`text-[11px] font-medium tabular-nums ${
                        n.isRead ? 'text-[#94A3B8]' : 'text-[#1877F2]'
                      }`}
                    >
                      {formatTimeAgo(n.createdAt)}
                      {n.category === 'profile_reminder' ? ' · Tap to upload photo' : ''}
                    </p>
                  </div>
                </button>
              ))
            )}
          </div>

          {/* Footer */}
          <div className="px-4 py-2.5 border-t border-[#E5EAF1] bg-[#F7F9FC] flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                onOpenAll();
              }}
              className="text-xs font-bold text-[#1877F2] hover:underline"
            >
              See all notifications
            </button>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="text-xs font-semibold text-[#64748B] hover:text-[#14213D]"
            >
              Close
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
