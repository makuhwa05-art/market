import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { onIdTokenChanged, signInWithPopup, signOut } from 'firebase/auth';
import { auth, googleAuthProvider } from '../lib/firebase';
import type { NotificationItem, UserProfile, WalletTransaction } from '../types';

const USER_TOKEN_KEY = 'blueyad_user_token';

function readStoredUserToken(): string | null {
  try {
    const val = window.localStorage.getItem(USER_TOKEN_KEY);
    return val && val.trim() ? val.trim() : null;
  } catch {
    return null;
  }
}

function writeStoredUserToken(token: string | null): void {
  try {
    if (token) {
      window.localStorage.setItem(USER_TOKEN_KEY, token);
    } else {
      window.localStorage.removeItem(USER_TOKEN_KEY);
    }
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
  phone: string;
  whatsapp: string;
  city: string;
  datingOptIn?: 'yes' | 'no' | 'unset';
}

interface AuthContextValue {
  user: UserProfile | null;
  notifications: NotificationItem[];
  walletTransactions: WalletTransaction[];
  unreadCount: number;
  loading: boolean;
  authError: string;
  authMethod: 'firebase' | 'credentials' | null;
  getFirebaseIdToken: () => Promise<string | null>;
  signInWithGoogle: () => Promise<UserProfile | null>;
  registerAccount: (payload: RegisterPayload) => Promise<UserProfile>;
  signInWithCredentials: (identifier: string, password: string) => Promise<UserProfile>;
  refreshProfile: () => Promise<void>;
  updateUser: (user: UserProfile) => void;
  markNotificationsRead: () => Promise<void>;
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
  const [loading, setLoading] = useState(true);
  const [authError, setAuthError] = useState('');
  const [authMethod, setAuthMethod] = useState<'firebase' | 'credentials' | null>(null);
  const authMethodRef = useRef<'firebase' | 'credentials' | null>(null);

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
    setUser(data.user);
    setNotifications(data.notifications ?? []);
    setWalletTransactions(data.walletTransactions ?? []);
    setUnreadCount(Number(data.unreadCount ?? 0));
    setAuthError('');
    return data.user as UserProfile;
  }, []);

  useEffect(() => {
    let active = true;
    const unsubscribe = onIdTokenChanged(auth, async (firebaseUser) => {
      if (!active) return;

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

  const signInWithGoogle = useCallback(async (): Promise<UserProfile | null> => {
    setAuthError('');
    try {
      const cred = await signInWithPopup(auth, googleAuthProvider);
      authMethodRef.current = 'firebase';
      setAuthMethod('firebase');
      writeStoredUserToken(null);
      const idToken = await cred.user.getIdToken();
      return await syncWithBackend(idToken);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Google sign-in was cancelled or failed.';
      setAuthError(message);
      throw new Error(message);
    }
  }, [syncWithBackend]);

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
    writeStoredUserToken(data.token);
    setToken(data.token);
    setUser(data.user);
    setNotifications(data.notifications ?? []);
    setWalletTransactions([]);
    setUnreadCount(Number(data.unreadCount ?? 0));
    setAuthError('');
    if (auth.currentUser) {
      await signOut(auth).catch(() => {});
    }
    return data.user as UserProfile;
  }, []);

  const signInWithCredentials = useCallback(
    async (identifier: string, password: string): Promise<UserProfile> => {
      setAuthError('');
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ identifier, password }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const message = data.error || 'Sign in failed.';
        setAuthError(message);
        throw new Error(message);
      }
      authMethodRef.current = 'credentials';
      setAuthMethod('credentials');
      writeStoredUserToken(data.token);
      setToken(data.token);
      setUser(data.user);
      setNotifications(data.notifications ?? []);
      setWalletTransactions(data.walletTransactions ?? []);
      setUnreadCount(Number(data.unreadCount ?? 0));
      setAuthError('');
      if (auth.currentUser) {
        await signOut(auth).catch(() => {});
      }
      return data.user as UserProfile;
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

  const logout = useCallback(async () => {
    authMethodRef.current = null;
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
    setAuthError('');
  }, []);

  const authHeaders = useCallback((): Record<string, string> => {
    const activeToken = token || (authMethodRef.current === 'credentials' ? readStoredUserToken() : null);
    if (!activeToken) return {};
    return { Authorization: `Bearer ${activeToken}` };
  }, [token]);

  return (
    <AuthContext.Provider
      value={{
        user,
        notifications,
        walletTransactions,
        unreadCount,
        loading,
        authError,
        authMethod,
        getFirebaseIdToken,
        signInWithGoogle,
        registerAccount,
        signInWithCredentials,
        refreshProfile,
        updateUser,
        markNotificationsRead,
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
