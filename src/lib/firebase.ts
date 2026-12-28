import { getApp, getApps, initializeApp } from 'firebase/app';
import {
  browserLocalPersistence,
  getAuth,
  GoogleAuthProvider,
  sendPasswordResetEmail,
  setPersistence,
} from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';

const app = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
export const auth = getAuth(app);

// Persist Firebase sign-in sessions across page reloads; ignore sandboxed storage blocks.
void setPersistence(auth, browserLocalPersistence).catch(() => {
  // browser session/memory fallback stays active automatically
});

export const googleAuthProvider = new GoogleAuthProvider();
googleAuthProvider.setCustomParameters({ prompt: 'select_account' });

export function getFirebaseErrorCode(err: unknown): string {
  if (err && typeof err === 'object' && 'code' in err) {
    return String((err as { code?: unknown }).code ?? '');
  }
  return '';
}

export function mapFirebaseAuthError(err: unknown, fallback = 'Authentication failed. Please try again.'): string {
  const code = getFirebaseErrorCode(err);
  const rawMsg = err instanceof Error ? err.message : '';

  if (rawMsg.includes('Pending promise was never set') || rawMsg.includes('INTERNAL ASSERTION FAILED')) {
    return 'The sign-in popup was interrupted. Close any extra popup window and try again, or sign in with your email and password.';
  }

  switch (code) {
    case 'auth/popup-blocked':
      return 'Your browser blocked the Google sign-in popup. Please allow popups for this site and try again.';
    case 'auth/unauthorized-domain':
      return 'This domain is not yet authorized for Firebase sign-in. Contact the administrator or sign in with email and password.';
    case 'auth/operation-not-allowed':
      return 'This sign-in or reset method is not enabled yet in Firebase Authentication. Use the BLUEYAD recovery form or Google sign-in instead.';
    case 'auth/network-request-failed':
      return 'Network connection error while contacting Google sign-in. Check your internet connection and try again.';
    case 'auth/too-many-requests':
      return 'Too many attempts. Please wait a few minutes and try again.';
    case 'auth/account-exists-with-different-credential':
      return 'An account already exists with this email using a different sign-in method. Sign in with your password or original provider.';
    case 'auth/user-disabled':
      return 'This account has been disabled. Please contact support.';
    case 'auth/invalid-email':
      return 'Please enter a valid email address.';
    case 'auth/user-not-found':
    case 'auth/wrong-password':
    case 'auth/invalid-credential':
      return 'Invalid email or password.';
    case 'auth/email-already-in-use':
      return 'An account with this email already exists. Try signing in or resetting your password.';
    case 'auth/weak-password':
      return 'Choose a stronger password (at least 6 characters).';
    case 'auth/missing-email':
      return 'Please enter your email address first.';
    case 'auth/expired-action-code':
      return 'This Firebase reset link has expired. Firebase limits reset links to 1 hour—request a new link and open only the newest email right away.';
    case 'auth/invalid-action-code':
      return 'This Firebase reset link was already used, replaced by a newer request, or pre-opened by an email scanner. Please request a fresh link and open only the newest one.';
    default:
      return rawMsg || fallback;
  }
}

export async function sendFirebasePasswordResetEmail(
  email: string
): Promise<{ ok: boolean; error?: string; providerDisabled?: boolean }> {
  const cleanEmail = email.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    return { ok: false, error: 'Please enter a valid email address.' };
  }
  try {
    await sendPasswordResetEmail(auth, cleanEmail);
    return { ok: true };
  } catch (err) {
    const code = getFirebaseErrorCode(err);
    if (code === 'auth/user-not-found') {
      // Never disclose whether an email exists
      return { ok: true };
    }
    if (code === 'auth/operation-not-allowed') {
      return {
        ok: false,
        providerDisabled: true,
        error:
          'Firebase email reset is not enabled for this project yet. Use the BLUEYAD password reset request above or ask an admin for a one-time recovery link.',
      };
    }
    return {
      ok: false,
      error: mapFirebaseAuthError(err, 'Could not send a Firebase reset email right now.'),
    };
  }
}
