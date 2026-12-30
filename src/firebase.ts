import { initializeApp } from 'firebase/app';
import {
  createUserWithEmailAndPassword,
  getAuth,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signOut,
  updateProfile,
  User,
} from 'firebase/auth';
import {
  doc,
  enableNetwork,
  type Firestore,
  getDocFromServer,
  getFirestore,
  initializeFirestore,
} from 'firebase/firestore';
import firebaseConfig from '../firebase-applet-config.json';

const app = initializeApp(firebaseConfig);

function createFirestoreInstance(): Firestore {
  if (typeof window !== 'undefined') {
    try {
      return initializeFirestore(
        app,
        {
          experimentalAutoDetectLongPolling: true,
          experimentalLongPollingOptions: {
            timeoutSeconds: 8,
          },
        },
        firebaseConfig.firestoreDatabaseId
      );
    } catch {
      return getFirestore(app, firebaseConfig.firestoreDatabaseId);
    }
  }
  return getFirestore(app, firebaseConfig.firestoreDatabaseId);
}

export const db = createFirestoreInstance();
export const auth = getAuth(app);

if (typeof window !== 'undefined') {
  window.addEventListener('online', () => {
    void enableNetwork(db).catch(() => {});
  });
}

export const FIREBASE_PROJECT_ID = firebaseConfig.projectId;
export const FIREBASE_AUTH_PROVIDERS_URL = `https://console.firebase.google.com/project/${firebaseConfig.projectId}/authentication/providers`;

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId: string | undefined;
    email: string | null | undefined;
    emailVerified: boolean | undefined;
    isAnonymous: boolean | undefined;
    tenantId: string | null | undefined;
    providerInfo: {
      providerId: string;
      displayName: string | null;
      email: string | null;
      photoUrl: string | null;
    }[];
  };
}

function buildFirestoreErrorInfo(
  error: unknown,
  operationType: OperationType,
  path: string | null
): FirestoreErrorInfo {
  return {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData.map((provider) => ({
          providerId: provider.providerId,
          displayName: provider.displayName,
          email: provider.email,
          photoUrl: provider.photoURL,
        })) || [],
    },
    operationType,
    path,
  };
}

export function logFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): FirestoreErrorInfo {
  const errInfo = buildFirestoreErrorInfo(error, operationType, path);
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  return errInfo;
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo = logFirestoreError(error, operationType, path);
  throw new Error(JSON.stringify(errInfo));
}

export function formatFirestoreErrorForUi(
  error: unknown,
  fallback = 'Could not save changes to Firebase. Please try again.'
): string {
  const rawMessage = error instanceof Error ? error.message : String(error ?? '');
  let innerError = rawMessage;
  let path: string | null = null;

  if (rawMessage.trim().startsWith('{')) {
    try {
      const parsed = JSON.parse(rawMessage) as {
        error?: unknown;
        path?: unknown;
      };
      if (typeof parsed.error === 'string' && parsed.error.trim()) {
        innerError = parsed.error.trim();
      }
      if (typeof parsed.path === 'string' && parsed.path.trim()) {
        path = parsed.path.trim();
      }
    } catch {
      // Keep rawMessage
    }
  }

  const lower = innerError.toLowerCase();
  if (
    lower.includes('missing or insufficient permissions') ||
    lower.includes('permission-denied')
  ) {
    return path
      ? `Permission denied for "${path}". Please make sure you are signed in as the authorized account and try again.`
      : 'Permission denied. Please verify your account permissions and try again.';
  }
  if (
    lower.includes('client is offline') ||
    lower.includes('could not reach cloud firestore') ||
    lower.includes('unavailable') ||
    lower.includes('failed to fetch') ||
    lower.includes('networkerror') ||
    lower.includes('network request failed') ||
    lower.includes('network error')
  ) {
    return 'Network error: Unable to reach the server right now. Please check your internet connection and retry.';
  }
  if (lower.includes('quota exceeded')) {
    return 'Database usage quota was exceeded. Please try again later.';
  }
  if (lower.includes('aborted') || lower.includes('failed-precondition')) {
    return 'Another update occurred at the same time. Please try again.';
  }

  return innerError && !innerError.startsWith('{') ? innerError : fallback;
}

export async function registerWithEmailPassword(
  email: string,
  password: string,
  displayName: string
): Promise<User> {
  const cred = await createUserWithEmailAndPassword(
    auth,
    email.trim().toLowerCase(),
    password
  );
  if (displayName.trim()) {
    await updateProfile(cred.user, { displayName: displayName.trim() });
  }
  return cred.user;
}

export async function loginWithEmailPassword(
  email: string,
  password: string
): Promise<User> {
  const cred = await signInWithEmailAndPassword(
    auth,
    email.trim().toLowerCase(),
    password
  );
  return cred.user;
}

export async function requestPasswordResetEmail(email: string): Promise<void> {
  await sendPasswordResetEmail(auth, email.trim().toLowerCase());
}

export async function signOutUser(): Promise<void> {
  await signOut(auth);
}

export function formatAuthError(err: unknown): {
  message: string;
  isProviderDisabled: boolean;
} {
  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: unknown }).code ?? '')
      : '';
  const rawMessage = err instanceof Error ? err.message : String(err ?? '');

  if (
    code === 'auth/operation-not-allowed' ||
    rawMessage.includes('OPERATION_NOT_ALLOWED') ||
    rawMessage.includes('PASSWORD_LOGIN_DISABLED')
  ) {
    return {
      message:
        'Email/Password sign-in needs to be enabled once in your Firebase Console before creating or signing in to accounts.',
      isProviderDisabled: true,
    };
  }

  switch (code) {
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      return {
        message: 'Invalid email address or password. Please check your credentials and try again.',
        isProviderDisabled: false,
      };
    case 'auth/email-already-in-use':
      return {
        message:
          'An account with this email already exists. Please sign in or use Forgot Password to reset it.',
        isProviderDisabled: false,
      };
    case 'auth/invalid-email':
      return {
        message: 'Please enter a valid email address.',
        isProviderDisabled: false,
      };
    case 'auth/weak-password':
      return {
        message:
          'Password is too weak. Please use at least 8 characters with letters and numbers.',
        isProviderDisabled: false,
      };
    case 'auth/too-many-requests':
      return {
        message:
          'Too many failed attempts. Please wait a few minutes or use Forgot Password.',
        isProviderDisabled: false,
      };
    case 'auth/user-disabled':
      return {
        message: 'This account has been disabled. Please contact support.',
        isProviderDisabled: false,
      };
    case 'auth/network-request-failed':
      return {
        message: 'Network error. Please check your internet connection and try again.',
        isProviderDisabled: false,
      };
    default:
      if (rawMessage.trim().startsWith('{')) {
        return {
          message: formatFirestoreErrorForUi(
            err,
            'Could not complete database setup for your account. Please try again.'
          ),
          isProviderDisabled: false,
        };
      }
      return {
        message:
          rawMessage && !rawMessage.startsWith('Firebase:')
            ? rawMessage
            : 'Authentication could not be completed. Please try again.',
        isProviderDisabled: false,
      };
  }
}

export async function testFirestoreConnection(): Promise<boolean> {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      await getDocFromServer(doc(db, 'test', 'connection'));
      return true;
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error ?? '');
      const isOffline =
        msg.toLowerCase().includes('the client is offline') ||
        msg.toLowerCase().includes('could not reach cloud firestore');
      if (!isOffline) {
        // Reaching the backend (even with permission-denied on /test/connection) confirms connectivity.
        return true;
      }
      if (attempt === 0) {
        await enableNetwork(db).catch(() => {});
        await new Promise((r) => setTimeout(r, 1000));
        continue;
      }
      console.error(
        'Please check your Firebase configuration — Firestore client is offline.'
      );
      return false;
    }
  }
  return false;
}
