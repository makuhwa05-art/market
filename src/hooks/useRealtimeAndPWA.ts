import { useCallback, useEffect, useRef, useState } from 'react';
import { registerSW } from 'virtual:pwa-register';
import {
  getOfflineQueue,
  getOfflineQueueCount,
  removeOfflineAction,
} from '../utils/localCache';

export type RealtimeEventType =
  | 'connected'
  | 'post:created'
  | 'post:updated'
  | 'post:deleted'
  | 'social:liked'
  | 'social:commented'
  | 'listing:moderated'
  | 'notification:new'
  | 'chat:message'
  | 'chat:typing'
  | 'chat:read'
  | 'chat:translated'
  | 'branding:updated';

export interface ParsedRealtimeEvent<T = Record<string, unknown>> {
  type: RealtimeEventType;
  payload: T;
  timestamp?: string;
}

type RealtimeListener = (event: ParsedRealtimeEvent) => void;

// =========================================================================
// GLOBAL AUTHENTICATED SSE STREAM HUB (fetch + ReadableStream, zero URL tokens)
// =========================================================================

const listeners = new Set<RealtimeListener>();
let currentAuthToken: string | null = null;
let activeController: AbortController | null = null;
let reconnectTimer: number | null = null;
let reconnectAttempts = 0;
let streamStarted = false;

function scheduleReconnect() {
  if (reconnectTimer !== null || typeof window === 'undefined') return;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
  const delays = [1500, 3000, 6000, 15000, 30000];
  const delay = delays[Math.min(reconnectAttempts, delays.length - 1)];
  reconnectAttempts += 1;
  reconnectTimer = window.setTimeout(() => {
    reconnectTimer = null;
    if (listeners.size > 0 || streamStarted) {
      void startSseConnection();
    }
  }, delay);
}

function dispatchRealtime(event: ParsedRealtimeEvent) {
  for (const listener of listeners) {
    try {
      listener(event);
    } catch {
      // isolate listener errors
    }
  }
}

async function startSseConnection() {
  if (typeof window === 'undefined') return;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return;

  if (reconnectTimer !== null) {
    window.clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }

  if (activeController) {
    activeController.abort();
    activeController = null;
  }

  const controller = new AbortController();
  activeController = controller;

  const headers: Record<string, string> = {
    Accept: 'text/event-stream',
  };
  if (currentAuthToken) {
    headers.Authorization = `Bearer ${currentAuthToken}`;
  }

  try {
    const response = await fetch('/api/realtime/stream', {
      method: 'GET',
      headers,
      signal: controller.signal,
      cache: 'no-store',
    });

    if (!response.ok || !response.body) {
      if (!controller.signal.aborted) {
        scheduleReconnect();
      }
      return;
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let buffer = '';

    while (!controller.signal.aborted) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      let sepIdx = buffer.indexOf('\n\n');
      while (sepIdx !== -1) {
        const rawBlock = buffer.slice(0, sepIdx);
        buffer = buffer.slice(sepIdx + 2);
        sepIdx = buffer.indexOf('\n\n');

        if (!rawBlock.trim()) continue;

        let eventName = 'message';
        const dataLines: string[] = [];
        for (const line of rawBlock.split('\n')) {
          if (line.startsWith(':')) continue; // heartbeat comment
          if (line.startsWith('event:')) {
            eventName = line.slice(6).trim();
          } else if (line.startsWith('data:')) {
            dataLines.push(line.slice(5).trim());
          }
        }

        if (dataLines.length === 0) continue;
        try {
          const parsed = JSON.parse(dataLines.join('\n')) as Record<string, unknown>;
          if (eventName === 'connected') {
            reconnectAttempts = 0;
            dispatchRealtime({
              type: 'connected',
              payload: parsed,
            });
          } else {
            const payload =
              parsed && typeof parsed.payload === 'object' && parsed.payload !== null
                ? (parsed.payload as Record<string, unknown>)
                : parsed;
            const resolvedType = ((parsed.type as RealtimeEventType) ||
              (eventName as RealtimeEventType)) as RealtimeEventType;
            dispatchRealtime({
              type: resolvedType,
              payload,
              timestamp: typeof parsed.timestamp === 'string' ? parsed.timestamp : undefined,
            });
          }
        } catch {
          // ignore malformed SSE chunk
        }
      }
    }

    if (!controller.signal.aborted) {
      scheduleReconnect();
    }
  } catch {
    if (!controller.signal.aborted) {
      scheduleReconnect();
    }
  }
}

export function ensureRealtimeStream() {
  if (typeof window === 'undefined') return;
  if (streamStarted && activeController) return;
  streamStarted = true;
  void startSseConnection();

  const onOnline = () => {
    reconnectAttempts = 0;
    void startSseConnection();
  };
  const onVisible = () => {
    if (!document.hidden && !activeController && streamStarted) {
      void startSseConnection();
    }
  };
  window.addEventListener('online', onOnline);
  document.addEventListener('visibilitychange', onVisible);
}

export function setRealtimeAuthToken(token: string | null) {
  const normalized = token && token.trim() ? token.trim() : null;
  if (normalized === currentAuthToken && activeController) return;
  currentAuthToken = normalized;
  reconnectAttempts = 0;
  if (streamStarted) {
    void startSseConnection();
  }
}

export function subscribeRealtimeEvent(
  eventTypes: RealtimeEventType[] | '*',
  handler: RealtimeListener
): () => void {
  ensureRealtimeStream();
  const typeSet = eventTypes === '*' ? null : new Set(eventTypes);
  const wrapped: RealtimeListener = (ev) => {
    if (!typeSet || typeSet.has(ev.type)) {
      handler(ev);
    }
  };
  listeners.add(wrapped);
  return () => {
    listeners.delete(wrapped);
  };
}

export function useRealtimeEvent(
  eventTypes: RealtimeEventType[],
  handler: RealtimeListener,
  enabled = true
) {
  const handlerRef = useRef(handler);
  handlerRef.current = handler;
  const key = eventTypes.join('|');

  useEffect(() => {
    if (!enabled) return;
    const types = key.split('|').filter(Boolean) as RealtimeEventType[];
    return subscribeRealtimeEvent(types, (ev) => handlerRef.current(ev));
  }, [key, enabled]);
}

// =========================================================================
// ONLINE STATUS & SAFE OFFLINE QUEUE FLUSH
// =========================================================================

let flushingQueue = false;

export async function flushOfflineQueue(
  getAuthHeaders: () => Record<string, string>
): Promise<number> {
  if (flushingQueue) return 0;
  if (typeof navigator !== 'undefined' && !navigator.onLine) return 0;

  const headers = getAuthHeaders();
  if (!headers.Authorization) return 0;

  flushingQueue = true;
  let syncedCount = 0;
  try {
    const queue = await getOfflineQueue();
    for (const item of queue) {
      let endpoint = '';
      if (item.action === 'social_like') endpoint = '/api/social/like';
      else if (item.action === 'social_comment') endpoint = '/api/social/comments';
      else if (item.action === 'saved_toggle') endpoint = '/api/saved/toggle';
      else {
        await removeOfflineAction(item.id);
        continue;
      }

      try {
        const res = await fetch(endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...headers,
          },
          body: JSON.stringify(item.payload),
        });
        if (res.ok || (res.status >= 400 && res.status < 500)) {
          await removeOfflineAction(item.id);
          if (res.ok) syncedCount += 1;
        } else {
          // Server error: retry later
          break;
        }
      } catch {
        // Offline again: retry later
        break;
      }
    }

    if (syncedCount > 0 && typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('blueyad:queue-flushed', { detail: { syncedCount } }));
    }
    return syncedCount;
  } finally {
    flushingQueue = false;
  }
}

export function useOnlineStatus() {
  const [online, setOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [queuedCount, setQueuedCount] = useState<number>(0);

  const refreshQueuedCount = useCallback(async () => {
    const count = await getOfflineQueueCount();
    setQueuedCount(count);
  }, []);

  useEffect(() => {
    refreshQueuedCount();
    const handleOnline = () => setOnline(true);
    const handleOffline = () => setOnline(false);
    const handleQueueChange = () => {
      void refreshQueuedCount();
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    window.addEventListener('blueyad:queue-changed', handleQueueChange);
    window.addEventListener('blueyad:queue-flushed', handleQueueChange);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('blueyad:queue-changed', handleQueueChange);
      window.removeEventListener('blueyad:queue-flushed', handleQueueChange);
    };
  }, [refreshQueuedCount]);

  return { online, queuedCount, refreshQueuedCount };
}

// =========================================================================
// INSTALLABLE PWA PROMPT & UPDATE HOOKS
// =========================================================================

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

export function usePWAInstall() {
  const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isInstalled, setIsInstalled] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    const standaloneMatch = window.matchMedia?.('(display-mode: standalone)').matches;
    const iosStandalone = Boolean((window.navigator as { standalone?: boolean }).standalone);
    return standaloneMatch || iosStandalone;
  });

  const isIosSafari = (() => {
    if (typeof navigator === 'undefined') return false;
    const ua = navigator.userAgent;
    const isIos = /iPhone|iPad|iPod/i.test(ua);
    const isOtherBrowser = /CriOS|FxiOS|EdgiOS|OPiOS/i.test(ua);
    const isSafari = /Safari/i.test(ua) && !isOtherBrowser;
    return isIos && isSafari && !isInstalled;
  })();

  useEffect(() => {
    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      setInstallPrompt(e as BeforeInstallPromptEvent);
    };
    const onInstalled = () => {
      setIsInstalled(true);
      setInstallPrompt(null);
    };
    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  const promptInstall = useCallback(async (): Promise<boolean> => {
    if (!installPrompt) return false;
    try {
      await installPrompt.prompt();
      const { outcome } = await installPrompt.userChoice;
      if (outcome === 'accepted') {
        setInstallPrompt(null);
        setIsInstalled(true);
        return true;
      }
    } catch {
      // user cancelled or browser blocked
    }
    return false;
  }, [installPrompt]);

  return {
    canPromptInstall: Boolean(installPrompt) && !isInstalled,
    isInstalled,
    canShowIosGuide: isIosSafari,
    promptInstall,
  };
}

export function usePWAUpdate() {
  const [needRefresh, setNeedRefresh] = useState(false);
  const [offlineReady, setOfflineReady] = useState(false);
  const updateFnRef = useRef<((reloadPage?: boolean) => Promise<void>) | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return;
    if (import.meta.env.DEV) {
      // Clean up any stale dev service worker left from earlier sessions
      void navigator.serviceWorker
        .getRegistrations()
        .then((regs) => {
          for (const reg of regs) {
            void reg.unregister();
          }
        })
        .catch(() => {});
      return;
    }
    try {
      const updateSW = registerSW({
        immediate: true,
        onNeedRefresh() {
          // Flag for silent private refresh without ever displaying an intrusive banner
          setNeedRefresh(true);
        },
        onOfflineReady() {
          setOfflineReady(true);
        },
      });
      updateFnRef.current = updateSW;
    } catch {
      // ignore if service worker registration blocked in sandbox
    }
  }, []);

  const applyUpdate = useCallback(() => {
    setNeedRefresh(false);
    if (updateFnRef.current) {
      void updateFnRef.current(true);
    }
  }, []);

  const dismiss = useCallback(() => {
    setNeedRefresh(false);
    setOfflineReady(false);
  }, []);

  return { needRefresh, offlineReady, applyUpdate, dismiss };
}
