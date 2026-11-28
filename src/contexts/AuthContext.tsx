import React, { createContext, useContext, useEffect, useState } from 'react';
import {
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import { auth, googleDriveProvider, googleProvider } from '../firebase';
import { ensureUserProfile } from '../services/userWorkspaceStore';
import type { AuthUserProfile, EcosystemRole } from '../types/cad';
import { buildGoogleAuthProfile, mapFirebaseAuthError } from './authHelpers';

interface LocalOpenSourceAuthInput {
  email: string;
  displayName?: string;
  password?: string;
  role?: EcosystemRole;
}

interface AuthContextValue {
  user: User | null;
  backendProfile: AuthUserProfile | null;
  sessionToken: string | null;
  googleAccessToken: string | null;
  authReady: boolean;
  authBusy: boolean;
  authError: string | null;
  signInWithGoogle: (role?: EcosystemRole) => Promise<User | null>;
  signInLocalOpenSource: (input: LocalOpenSourceAuthInput) => Promise<AuthUserProfile>;
  connectGoogleDrive: () => Promise<string | null>;
  logout: () => Promise<void>;
  clearAuthError: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<User | null>(null);
  const [backendProfile, setBackendProfile] = useState<AuthUserProfile | null>(null);
  const [sessionToken, setSessionToken] = useState<string | null>(null);
  const [googleAccessToken, setGoogleAccessToken] = useState<string | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const syncFirebaseSessionWithBackend = async (
    fbUser: User,
    role: EcosystemRole = 'client'
  ): Promise<AuthUserProfile> => {
    const fallbackProfile = buildGoogleAuthProfile(fbUser, role);
    try {
      const idToken = await fbUser.getIdToken();
      const resp = await fetch('/api/auth/firebase-session', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken, role }),
      });
      if (resp.ok) {
        const data = (await resp.json()) as {
          profile?: AuthUserProfile;
          sessionToken?: string;
        };
        if (data.profile) {
          const verifiedProfile: AuthUserProfile = {
            ...data.profile,
            provider: 'google',
            offlineMode: false,
          };
          setBackendProfile(verifiedProfile);
          setSessionToken(data.sessionToken ?? data.profile.sessionToken ?? null);
          return verifiedProfile;
        }
      }
    } catch {
      // Backend session sync is supplemental; Firebase Auth remains authoritative.
    }
    setBackendProfile((prev) => prev ?? fallbackProfile);
    return fallbackProfile;
  };

  useEffect(() => {
    let active = true;
    let onlineRetryHandler: (() => void) | null = null;

    const cleanupRetry = () => {
      if (onlineRetryHandler) {
        window.removeEventListener('online', onlineRetryHandler);
        onlineRetryHandler = null;
      }
    };

    const restoreOpenSourceSession = async () => {
      try {
        const resp = await fetch('/api/auth/session', {
          method: 'GET',
          credentials: 'include',
        });
        if (!active || !resp.ok) return;
        const data = (await resp.json()) as {
          authenticated?: boolean;
          profile?: AuthUserProfile | null;
        };
        if (data.authenticated && data.profile) {
          setBackendProfile({
            ...data.profile,
            offlineMode: false,
          });
          setSessionToken(data.profile.sessionToken ?? null);
        }
      } catch {
        // Ignore offline/network probe failure; Firebase listener still settles authReady
      } finally {
        if (active) setAuthReady(true);
      }
    };

    void restoreOpenSourceSession();

    const unsub = onAuthStateChanged(auth, async (nextUser) => {
      if (!active) return;
      cleanupRetry();
      setUser(nextUser);
      setAuthReady(true);

      if (nextUser) {
        void syncFirebaseSessionWithBackend(nextUser);
        try {
          await ensureUserProfile(nextUser);
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          if (msg.includes('client is offline') || msg.includes('unavailable')) {
            console.warn(
              'Firestore temporariamente offline ao sincronizar perfil; aguardando reconexão.'
            );
            onlineRetryHandler = () => {
              void ensureUserProfile(nextUser).catch(() => {});
              cleanupRetry();
            };
            window.addEventListener('online', onlineRetryHandler, { once: true });
          } else {
            console.error('Erro ao inicializar perfil do usuário:', err);
          }
        }
      } else {
        setBackendProfile((prev) => (prev?.provider === 'google' ? null : prev));
        setGoogleAccessToken(null);
      }
    });

    return () => {
      active = false;
      cleanupRetry();
      unsub();
    };
  }, []);

  const signInLocalOpenSource = async (
    input: LocalOpenSourceAuthInput
  ): Promise<AuthUserProfile> => {
    setAuthBusy(true);
    setAuthError(null);
    try {
      const resp = await fetch('/api/auth/login', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: input.email.trim(),
          displayName: input.displayName?.trim() || undefined,
          password: input.password || undefined,
          provider: 'proprietary',
          role: input.role ?? 'client',
          offlineMode: false,
        }),
      });
      const data = (await resp.json()) as {
        profile?: AuthUserProfile;
        sessionToken?: string;
        error?: string;
      };
      if (!resp.ok || !data.profile) {
        throw new Error(data.error || 'Falha na autenticação local SQLite.');
      }
      const resolved: AuthUserProfile = {
        ...data.profile,
        provider: 'proprietary',
        offlineMode: false,
      };
      setBackendProfile(resolved);
      setSessionToken(data.sessionToken ?? resolved.sessionToken ?? null);
      setAuthReady(true);
      return resolved;
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Erro ao autenticar na sessão local open-source.';
      setAuthError(message);
      throw new Error(message);
    } finally {
      setAuthBusy(false);
    }
  };

  const signInWithGoogle = async (role: EcosystemRole = 'client'): Promise<User | null> => {
    setAuthBusy(true);
    setAuthError(null);
    try {
      const cred = await signInWithPopup(auth, googleProvider);
      const oauthCred = GoogleAuthProvider.credentialFromResult(cred);
      if (oauthCred?.accessToken) {
        setGoogleAccessToken(oauthCred.accessToken);
      }
      if (cred.user) {
        await ensureUserProfile(cred.user);
        await syncFirebaseSessionWithBackend(cred.user, role);
      }
      return cred.user ?? null;
    } catch (err) {
      const message = mapFirebaseAuthError(err, 'Google');
      setAuthError(message);
      throw new Error(message);
    } finally {
      setAuthBusy(false);
    }
  };

  const connectGoogleDrive = async (): Promise<string | null> => {
    setAuthBusy(true);
    setAuthError(null);
    try {
      const cred = await signInWithPopup(auth, googleDriveProvider);
      const oauthCred = GoogleAuthProvider.credentialFromResult(cred);
      const token = oauthCred?.accessToken ?? null;
      setGoogleAccessToken(token);
      if (cred.user) {
        await ensureUserProfile(cred.user);
        await syncFirebaseSessionWithBackend(cred.user);
      }
      return token;
    } catch (err) {
      const message = mapFirebaseAuthError(err, 'Google Drive');
      setAuthError(message);
      throw new Error(message);
    } finally {
      setAuthBusy(false);
    }
  };

  const logout = async () => {
    setAuthBusy(true);
    setAuthError(null);
    try {
      await Promise.all([
        signOut(auth).catch(() => {}),
        fetch('/api/auth/logout', { method: 'POST', credentials: 'include' }).catch(() => {}),
      ]);
      setUser(null);
      setBackendProfile(null);
      setSessionToken(null);
      setGoogleAccessToken(null);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Falha ao encerrar sessão.');
    } finally {
      setAuthBusy(false);
    }
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        backendProfile,
        sessionToken,
        googleAccessToken,
        authReady,
        authBusy,
        authError,
        signInWithGoogle,
        signInLocalOpenSource,
        connectGoogleDrive,
        logout,
        clearAuthError: () => setAuthError(null),
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth deve ser utilizado dentro de AuthProvider.');
  }
  return ctx;
}
