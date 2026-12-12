import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut } from 'firebase/auth';
import { auth, googleAuthProvider } from '../lib/firebase';
import type { NotificationItem, UserProfile, WalletTransaction } from '../types';

export interface RegisterPayload {
  fullName: string;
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
  // Held strictly in React memory for session security
  const [token, setToken] = useState<string | null>(null);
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
    const unsubscribe = onAuthStateChanged(auth, async (firebaseUser) => {
      if (!firebaseUser) {
        if (authMethodRef.current !== 'credentials') {
          authMethodRef.current = null;
          setAuthMethod(null);
          setToken(null);
          setUser(null);
          setNotifications([]);
          setWalletTransactions([]);
          setUnreadCount(0);
        }
        setLoading(false);
        return;
      }

      try {
        authMethodRef.current = 'firebase';
        setAuthMethod('firebase');
        const idToken = await firebaseUser.getIdToken();
        await syncWithBackend(idToken);
      } catch (err) {
        authMethodRef.current = null;
        setAuthMethod(null);
        setAuthError(err instanceof Error ? err.message : 'Account sign-in failed.');
        setToken(null);
        setUser(null);
      } finally {
        setLoading(false);
      }
    });

    return () => unsubscribe();
  }, [syncWithBackend]);

  const signInWithGoogle = useCallback(async (): Promise<UserProfile | null> => {
    setAuthError('');
    try {
      const cred = await signInWithPopup(auth, googleAuthProvider);
      authMethodRef.current = 'firebase';
      setAuthMethod('firebase');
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
    if (auth.currentUser) {
      await signOut(auth).catch(() => {});
    }
    authMethodRef.current = 'credentials';
    setAuthMethod('credentials');
    setToken(data.token);
    setUser(data.user);
    setNotifications(data.notifications ?? []);
    setWalletTransactions([]);
    setUnreadCount(Number(data.unreadCount ?? 0));
    setAuthError('');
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
      if (auth.currentUser) {
        await signOut(auth).catch(() => {});
      }
      authMethodRef.current = 'credentials';
      setAuthMethod('credentials');
      setToken(data.token);
      setUser(data.user);
      setNotifications(data.notifications ?? []);
      setWalletTransactions(data.walletTransactions ?? []);
      setUnreadCount(Number(data.unreadCount ?? 0));
      setAuthError('');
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
    if (token) {
      await syncWithBackend(token);
    }
  }, [syncWithBackend, token]);

  const updateUser = useCallback((nextUser: UserProfile) => {
    setUser(nextUser);
  }, []);

  const markNotificationsRead = useCallback(async () => {
    if (!token) return;
    const res = await fetch('/api/auth/notifications/read', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    });
    if (res.ok) {
      setNotifications((prev) => prev.map((n) => ({ ...n, isRead: true })));
      setUnreadCount(0);
    }
  }, [token]);

  const logout = useCallback(async () => {
    authMethodRef.current = null;
    setAuthMethod(null);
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
    if (!token) return {};
    return { Authorization: `Bearer ${token}` };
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
