import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { onIdTokenChanged, signInWithPopup, signOut } from 'firebase/auth';
import { auth, getFirebaseErrorCode, googleAuthProvider, mapFirebaseAuthError } from '../lib/firebase';
import { normalizeLanguageCode, translateUi, type SupportedLanguageCode } from '../i18n/translations';
import {
  ensureRealtimeStream,
  flushOfflineQueue,
  setRealtimeAuthToken,
  useRealtimeEvent,
} from '../hooks/useRealtimeAndPWA';
import type {
  NotificationItem,
  PlatformConfigSummary,
  UserProfile,
  WalletTransaction,
} from '../types';

const USER_TOKEN_KEY = 'blueyad_user_token';
const LANG_STORAGE_KEY = 'blueyad_lang';

function readStoredUserToken(): string | null {
  try {
    const localVal = window.localStorage.getItem(USER_TOKEN_KEY);
    if (localVal && localVal.trim()) return localVal.trim();
    const sessionVal = window.sessionStorage.getItem(USER_TOKEN_KEY);
    return sessionVal && sessionVal.trim() ? sessionVal.trim() : null;
  } catch {
    return null;
  }
}

function writeStoredUserToken(token: string | null, rememberMe = true): void {
  try {
    if (token) {
      if (rememberMe) {
        window.localStorage.setItem(USER_TOKEN_KEY, token);
        window.sessionStorage.removeItem(USER_TOKEN_KEY);
      } else {
        window.sessionStorage.setItem(USER_TOKEN_KEY, token);
        window.localStorage.removeItem(USER_TOKEN_KEY);
      }
    } else {
      window.localStorage.removeItem(USER_TOKEN_KEY);
      window.sessionStorage.removeItem(USER_TOKEN_KEY);
    }
  } catch {
    // ignore storage restriction
  }
}

function readStoredLanguage(): SupportedLanguageCode {
  try {
    return normalizeLanguageCode(window.localStorage.getItem(LANG_STORAGE_KEY));
  } catch {
    return 'en';
  }
}

function writeStoredLanguage(lang: SupportedLanguageCode): void {
  try {
    window.localStorage.setItem(LANG_STORAGE_KEY, lang);
  } catch {
    // ignore storage restriction
  }
}

export interface RegisterPayload {
  fullName: string;
  firstName?: string;
  surname?: string;
  email: string;
  password: string;
  confirmPassword?: string;
  rememberMe?: boolean;
  phone: string;
  whatsapp: string;
  country?: string;
  province?: string;
  city: string;
  suburb?: string;
  preferredLanguage?: SupportedLanguageCode;
  datingOptIn?: 'yes' | 'no' | 'unset';
}

export interface DetectedLocationInfo {
  autoDetectEnabled: boolean;
  manuallySet: boolean;
  detectedCountry: string;
  suggestedProvince: string;
  suggestedCity: string;
  suggestedSuburb: string;
  approximate: boolean;
}

interface AuthContextValue {
  user: UserProfile | null;
  notifications: NotificationItem[];
  walletTransactions: WalletTransaction[];
  unreadCount: number;
  chatUnreadCount: number;
  loading: boolean;
  authError: string;
  authMethod: 'firebase' | 'credentials' | null;
  language: SupportedLanguageCode;
  platformConfig: PlatformConfigSummary | null;
  detectedLocation: DetectedLocationInfo | null;
  t: (key: string, fallback?: string) => string;
  setLanguage: (lang: SupportedLanguageCode) => Promise<void>;
  refreshPlatformConfig: () => Promise<void>;
  refreshChatUnread: () => Promise<void>;
  refreshDetectedLocation: () => Promise<DetectedLocationInfo | null>;
  getFirebaseIdToken: () => Promise<string | null>;
  firebaseEmail: string | null;
  signInWithGoogle: () => Promise<UserProfile | null>;
  registerAccount: (payload: RegisterPayload) => Promise<UserProfile>;
  signInWithCredentials: (
    identifier: string,
    password: string,
    rememberMe?: boolean
  ) => Promise<UserProfile>;
  updateCredentialToken: (nextToken: string) => void;
  startImpersonationSession: (nextToken: string) => Promise<UserProfile>;
  refreshProfile: () => Promise<void>;
  updateUser: (user: UserProfile) => void;
  markNotificationsRead: () => Promise<void>;
  markNotificationRead: (id: number) => Promise<void>;
  clearReadNotifications: () => Promise<number>;
  logout: () => Promise<void>;
  authHeaders: () => Record<string, string>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [token, setToken] = useState<string | null>(() => readStoredUserToken());
  const [user, setUser] = useState<UserProfile | null>(null);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [walletTransactions, setWalletTransactions] = useState<WalletTransaction[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [chatUnreadCount, setChatUnreadCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [authError, setAuthError] = useState('');
  const [authMethod, setAuthMethod] = useState<'firebase' | 'credentials' | null>(null);
  const [language, setLanguageState] = useState<SupportedLanguageCode>(() => readStoredLanguage());
  const [platformConfig, setPlatformConfig] = useState<PlatformConfigSummary | null>(null);
  const [detectedLocation, setDetectedLocation] = useState<DetectedLocationInfo | null>(null);
  const authMethodRef = useRef<'firebase' | 'credentials' | null>(null);
  const googlePopupInFlightRef = useRef(false);
  const isImpersonatingRef = useRef(false);
  const impersonationTransitionRef = useRef(false);

  const authHeaders = useCallback((): Record<string, string> => {
    const activeToken = token || (authMethodRef.current === 'credentials' ? readStoredUserToken() : null);
    if (!activeToken) return {};
    return { Authorization: `Bearer ${activeToken}` };
  }, [token]);

  const refreshPlatformConfig = useCallback(async () => {
    try {
      const res = await fetch('/api/config/public');
      if (!res.ok) return;
      const data = await res.json();
      if (data.config) {
        setPlatformConfig(data.config);
      }
    } catch {
      // non-blocking
    }
  }, []);

  const refreshChatUnread = useCallback(async () => {
    const headers = authHeaders();
    if (!headers.Authorization) {
      setChatUnreadCount(0);
      return;
    }
    try {
      const res = await fetch('/api/chat/unread-count', { headers });
      if (!res.ok) return;
      const data = await res.json();
      setChatUnreadCount(Number(data.unreadCount ?? 0));
    } catch {
      // non-blocking
    }
  }, [authHeaders]);

  const refreshDetectedLocation = useCallback(async (): Promise<DetectedLocationInfo | null> => {
    try {
      const res = await fetch('/api/location/detect', { headers: authHeaders() });
      if (!res.ok) return null;
      const data = (await res.json()) as DetectedLocationInfo;
      setDetectedLocation(data);
      return data;
    } catch {
      return null;
    }
  }, [authHeaders]);

  useEffect(() => {
    refreshPlatformConfig();
    refreshDetectedLocation();
  }, [refreshPlatformConfig, refreshDetectedLocation]);

  const syncWithBackend = useCallback(async (idToken: string): Promise<UserProfile | null> => {
    const res = await fetch('/api/auth/me', {
      headers: { Authorization: `Bearer ${idToken}` },
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      if (res.status === 401 || res.status === 403) {
        writeStoredUserToken(null);
      }
      throw new Error(data.error || 'Could not load your account profile.');
    }
    setToken(idToken);
    const loadedUser = data.user as UserProfile;
    isImpersonatingRef.current = Boolean(loadedUser?.impersonatedBy);
    setUser(loadedUser);
    if (loadedUser?.preferredLanguage) {
      const norm = normalizeLanguageCode(loadedUser.preferredLanguage);
      setLanguageState(norm);
      writeStoredLanguage(norm);
    }
    setNotifications(data.notifications ?? []);
    setWalletTransactions(data.walletTransactions ?? []);
    setUnreadCount(Number(data.unreadCount ?? 0));
    setAuthError('');
    return loadedUser;
  }, []);

  useEffect(() => {
    let active = true;
    const unsubscribe = onIdTokenChanged(auth, async (firebaseUser) => {
      if (!active || impersonationTransitionRef.current) return;

      if (!firebaseUser) {
        if (authMethodRef.current === 'credentials') {
          setLoading(false);
          return;
        }
        const storedToken = readStoredUserToken();
        if (storedToken) {
          try {
            authMethodRef.current = 'credentials';
            setAuthMethod('credentials');
            await syncWithBackend(storedToken);
          } catch {
            if (!active) return;
            writeStoredUserToken(null);
            authMethodRef.current = null;
            setAuthMethod(null);
            setToken(null);
            setUser(null);
            setNotifications([]);
            setWalletTransactions([]);
            setUnreadCount(0);
            setChatUnreadCount(0);
          } finally {
            if (active) setLoading(false);
          }
          return;
        }

        authMethodRef.current = null;
        setAuthMethod(null);
        setToken(null);
        setUser(null);
        setNotifications([]);
        setWalletTransactions([]);
        setUnreadCount(0);
        setChatUnreadCount(0);
        setLoading(false);
        return;
      }

      try {
        authMethodRef.current = 'firebase';
        setAuthMethod('firebase');
        writeStoredUserToken(null);
        const idToken = await firebaseUser.getIdToken();
        if (!active) return;
        await syncWithBackend(idToken);
      } catch (err) {
        if (!active) return;
        authMethodRef.current = null;
        setAuthMethod(null);
        setAuthError(err instanceof Error ? err.message : 'Account sign-in failed.');
        setToken(null);
        setUser(null);
      } finally {
        if (active) setLoading(false);
      }
    });

    return () => {
      active = false;
      unsubscribe();
    };
  }, [syncWithBackend]);

  useEffect(() => {
    ensureRealtimeStream();
    setRealtimeAuthToken(token);
  }, [token]);

  useRealtimeEvent(
    ['notification:new'],
    (ev) => {
      if (!user) return;
      const incoming = ev.payload as Partial<NotificationItem> & { userId?: number };
      if (incoming.userId && incoming.userId !== user.id) return;
      if (typeof incoming.id === 'number') {
        setNotifications((prev) => {
          if (prev.some((n) => n.id === incoming.id)) return prev;
          const item: NotificationItem = {
            id: incoming.id!,
            userId: incoming.userId ?? user.id,
            title: String(incoming.title ?? 'Update'),
            message: String(incoming.message ?? ''),
            category: String(incoming.category ?? 'account'),
            isRead: false,
            createdAt: String(incoming.createdAt ?? new Date().toISOString()),
          };
          setUnreadCount((c) => c + 1);
          return [item, ...prev].slice(0, 40);
        });
      } else {
        setUnreadCount((c) => c + 1);
      }
      if ((incoming.category === 'account' || incoming.category === 'verification') && token) {
        void syncWithBackend(token).catch(() => {});
      }
    },
    Boolean(user)
  );

  useRealtimeEvent(
    ['chat:message'],
    (ev) => {
      if (!user) return;
      const p = ev.payload as {
        senderId?: number;
        recipientId?: number;
      };
      if (p.recipientId === user.id) {
        setChatUnreadCount((c) => c + 1);
      }
    },
    Boolean(user)
  );

  useEffect(() => {
    if (!user) {
      setChatUnreadCount(0);
      return;
    }
    refreshChatUnread();
    // Flush any safe social/bookmark actions queued while offline
    void flushOfflineQueue(authHeaders);

    const onOnline = () => {
      void flushOfflineQueue(authHeaders);
      refreshChatUnread();
    };
    window.addEventListener('online', onOnline);

    // Gentle visibility-aware fallback poll (SSE handles instant updates)
    const timer = window.setInterval(() => {
      if (!document.hidden) {
        refreshChatUnread();
      }
    }, 60_000);

    return () => {
      window.removeEventListener('online', onOnline);
      window.clearInterval(timer);
    };
  }, [user, refreshChatUnread, authHeaders]);

  const setLanguage = useCallback(
    async (lang: SupportedLanguageCode) => {
      const normalized = normalizeLanguageCode(lang);
      setLanguageState(normalized);
      writeStoredLanguage(normalized);

      const headers = authHeaders();
      if (headers.Authorization) {
        try {
          const res = await fetch('/api/auth/language', {
            method: 'PUT',
            headers: {
              'Content-Type': 'application/json',
              ...headers,
            },
            body: JSON.stringify({ preferredLanguage: normalized }),
          });
          if (res.ok) {
            const data = await res.json();
            if (data.user) setUser(data.user);
          }
        } catch {
          // non-blocking fallback to local state
        }
      }
    },
    [authHeaders]
  );

  const t = useCallback(
    (key: string, fallback?: string) => translateUi(language, key, fallback),
    [language]
  );

  const signInWithGoogle = useCallback(async (): Promise<UserProfile | null> => {
    if (googlePopupInFlightRef.current) {
      return null;
    }
    googlePopupInFlightRef.current = true;
    setAuthError('');
    try {
      const cred = await signInWithPopup(auth, googleAuthProvider);
      authMethodRef.current = 'firebase';
      setAuthMethod('firebase');
      writeStoredUserToken(null);
      const idToken = await cred.user.getIdToken();
      return await syncWithBackend(idToken);
    } catch (err) {
      const code = getFirebaseErrorCode(err);
      if (
        code === 'auth/popup-closed-by-user' ||
        code === 'auth/cancelled-popup-request'
      ) {
        return null;
      }
      const message = mapFirebaseAuthError(err, 'Google sign-in was cancelled or failed.');
      setAuthError(message);
      throw new Error(message);
    } finally {
      googlePopupInFlightRef.current = false;
    }
  }, [syncWithBackend]);

  const updateCredentialToken = useCallback((nextToken: string) => {
    if (!nextToken) return;
    authMethodRef.current = 'credentials';
    setAuthMethod('credentials');
    writeStoredUserToken(nextToken, !isImpersonatingRef.current);
    setToken(nextToken);
  }, []);

  const startImpersonationSession = useCallback(
    async (nextToken: string): Promise<UserProfile> => {
      if (!nextToken || !nextToken.trim()) {
        throw new Error('Missing impersonation session token.');
      }
      impersonationTransitionRef.current = true;
      try {
        authMethodRef.current = 'credentials';
        setAuthMethod('credentials');
        if (auth.currentUser) {
          await signOut(auth).catch(() => {});
        }
        // Always store impersonation tokens in tab-scoped sessionStorage only (never localStorage)
        writeStoredUserToken(nextToken.trim(), false);
        const loaded = await syncWithBackend(nextToken.trim());
        if (!loaded) {
          throw new Error('Could not open user session.');
        }
        isImpersonatingRef.current = Boolean(loaded.impersonatedBy);
        return loaded;
      } catch (err) {
        writeStoredUserToken(null);
        isImpersonatingRef.current = false;
        throw err;
      } finally {
        impersonationTransitionRef.current = false;
      }
    },
    [syncWithBackend]
  );

  const registerAccount = useCallback(async (payload: RegisterPayload): Promise<UserProfile> => {
    setAuthError('');
    const res = await fetch('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const message = data.error || 'Could not create your account.';
      setAuthError(message);
      throw new Error(message);
    }
    authMethodRef.current = 'credentials';
    setAuthMethod('credentials');
    writeStoredUserToken(data.token, payload.rememberMe !== false);
    setToken(data.token);
    const createdUser = data.user as UserProfile;
    setUser(createdUser);
    if (createdUser?.preferredLanguage) {
      const norm = normalizeLanguageCode(createdUser.preferredLanguage);
      setLanguageState(norm);
      writeStoredLanguage(norm);
    }
    setNotifications(data.notifications ?? []);
    setWalletTransactions([]);
    setUnreadCount(Number(data.unreadCount ?? 0));
    setAuthError('');
    if (auth.currentUser) {
      await signOut(auth).catch(() => {});
    }
    return createdUser;
  }, []);

  const signInWithCredentials = useCallback(
    async (
      identifier: string,
      password: string,
      rememberMe = true
    ): Promise<UserProfile> => {
      setAuthError('');
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ identifier, password, rememberMe }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const message = data.error || 'Sign in failed.';
        setAuthError(message);
        throw new Error(message);
      }
      authMethodRef.current = 'credentials';
      setAuthMethod('credentials');
      writeStoredUserToken(data.token, rememberMe);
      setToken(data.token);
      const signedInUser = data.user as UserProfile;
      setUser(signedInUser);
      if (signedInUser?.preferredLanguage) {
        const norm = normalizeLanguageCode(signedInUser.preferredLanguage);
        setLanguageState(norm);
        writeStoredLanguage(norm);
      }
      setNotifications(data.notifications ?? []);
      setWalletTransactions(data.walletTransactions ?? []);
      setUnreadCount(Number(data.unreadCount ?? 0));
      setAuthError('');
      if (auth.currentUser) {
        await signOut(auth).catch(() => {});
      }
      return signedInUser;
    },
    []
  );

  const getFirebaseIdToken = useCallback(async (): Promise<string | null> => {
    if (!auth.currentUser) return null;
    try {
      return await auth.currentUser.getIdToken();
    } catch {
      return null;
    }
  }, []);

  const refreshProfile = useCallback(async () => {
    const current = auth.currentUser;
    if (authMethodRef.current === 'firebase' && current) {
      const idToken = await current.getIdToken();
      await syncWithBackend(idToken);
      return;
    }
    const activeToken = token || readStoredUserToken();
    if (activeToken) {
      await syncWithBackend(activeToken);
    }
  }, [syncWithBackend, token]);

  const updateUser = useCallback((nextUser: UserProfile) => {
    setUser(nextUser);
    if (nextUser.preferredLanguage) {
      const norm = normalizeLanguageCode(nextUser.preferredLanguage);
      setLanguageState(norm);
      writeStoredLanguage(norm);
    }
  }, []);

  const markNotificationsRead = useCallback(async () => {
    const activeToken = token || readStoredUserToken();
    if (!activeToken) return;
    const res = await fetch('/api/auth/notifications/read', {
      method: 'POST',
      headers: { Authorization: `Bearer ${activeToken}` },
    });
    if (res.ok) {
      setNotifications((prev) => prev.map((n) => ({ ...n, isRead: true })));
      setUnreadCount(0);
    }
  }, [token]);

  const markNotificationRead = useCallback(async (id: number) => {
    const activeToken = token || readStoredUserToken();
    if (!activeToken) return;
    const res = await fetch(`/api/auth/notifications/${id}/read`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${activeToken}` },
    });
    if (res.ok) {
      setNotifications((prev) => {
        const next = prev.map((n) => (n.id === id ? { ...n, isRead: true } : n));
        setUnreadCount(next.filter((n) => !n.isRead).length);
        return next;
      });
    }
  }, [token]);

  const clearReadNotifications = useCallback(async (): Promise<number> => {
    const activeToken = token || readStoredUserToken();
    if (!activeToken) return 0;
    const res = await fetch('/api/auth/notifications/read', {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${activeToken}` },
    });
    if (res.ok) {
      const data = await res.json().catch(() => ({}));
      setNotifications((prev) => prev.filter((n) => !n.isRead));
      return Number(data.deletedCount ?? 0);
    }
    return 0;
  }, [token]);

  const logout = useCallback(async () => {
    authMethodRef.current = null;
    isImpersonatingRef.current = false;
    setAuthMethod(null);
    writeStoredUserToken(null);
    if (auth.currentUser) {
      await signOut(auth);
    }
    setToken(null);
    setUser(null);
    setNotifications([]);
    setWalletTransactions([]);
    setUnreadCount(0);
    setChatUnreadCount(0);
    setAuthError('');
  }, []);

  return (
    <AuthContext.Provider
      value={{
        user,
        notifications,
        walletTransactions,
        unreadCount,
        chatUnreadCount,
        loading,
        authError,
        authMethod,
        language,
        platformConfig,
        detectedLocation,
        t,
        setLanguage,
        refreshPlatformConfig,
        refreshChatUnread,
        refreshDetectedLocation,
        getFirebaseIdToken,
        firebaseEmail: auth.currentUser?.email ?? null,
        signInWithGoogle,
        registerAccount,
        signInWithCredentials,
        updateCredentialToken,
        startImpersonationSession,
        refreshProfile,
        updateUser,
        markNotificationsRead,
        markNotificationRead,
        clearReadNotifications,
        logout,
        authHeaders,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}
