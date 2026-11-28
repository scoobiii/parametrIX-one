import { buildUserProfileWithRole } from '../kernel/ecosystemErpLogistics';
import type { AuthUserProfile, EcosystemRole } from '../types/cad';

export interface FirebaseUserLike {
  uid?: string | null;
  email?: string | null;
  displayName?: string | null;
  emailVerified?: boolean | null;
}

export function isVerifiedGoogleUser(user: FirebaseUserLike | null | undefined): boolean {
  if (!user) return false;
  const uid = typeof user.uid === 'string' ? user.uid.trim() : '';
  const email = typeof user.email === 'string' ? user.email.trim() : '';
  return uid.length > 0 && email.includes('@') && user.emailVerified === true;
}

export function buildGoogleAuthProfile(
  fbUser: FirebaseUserLike,
  role: EcosystemRole = 'client',
  existing?: Partial<AuthUserProfile> | null
): AuthUserProfile {
  const uid = (fbUser.uid || '').trim();
  const email = (fbUser.email || '').trim();
  if (!uid || !email) {
    throw new Error('Usuário Google autenticado sem UID ou e-mail válido.');
  }
  const fallbackName = email.split('@')[0] || 'Usuário Google';
  const displayName = (fbUser.displayName?.trim() || existing?.displayName?.trim() || fallbackName).slice(
    0,
    120
  );

  const built = buildUserProfileWithRole(
    {
      id: uid,
      email,
      displayName,
      provider: 'google',
      offlineMode: false,
    },
    role,
    existing?.agentConfig
  );

  return {
    ...built,
    handleAt: existing?.handleAt || built.handleAt,
    phone: existing?.phone ?? built.phone,
    address: existing?.address ?? built.address,
    computeSharePct: existing?.computeSharePct ?? built.computeSharePct,
    offlineMode: false,
  };
}

export function mapFirebaseAuthError(err: unknown, contextLabel = 'Google'): string {
  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: unknown }).code ?? '')
      : '';

  if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
    return `Login com ${contextLabel} cancelado antes da conclusão.`;
  }
  if (code === 'auth/popup-blocked') {
    return `Pop-up bloqueado pelo navegador. Permita pop-ups para entrar com ${contextLabel}.`;
  }
  if (code === 'auth/unauthorized-domain') {
    return 'Domínio atual não autorizado no Firebase Authentication. Verifique os domínios autorizados no Firebase Console.';
  }
  if (code === 'auth/operation-not-allowed') {
    return `O provedor ${contextLabel} precisa estar ativado no Firebase Console (Authentication > Sign-in method).`;
  }
  if (code === 'auth/network-request-failed') {
    return `Falha de rede ao conectar ao Firebase Authentication (${contextLabel}).`;
  }
  if (code === 'auth/account-exists-with-different-credential') {
    return 'Já existe uma conta vinculada a este e-mail com outro método de login.';
  }
  return err instanceof Error && err.message.trim()
    ? `Falha na autenticação ${contextLabel}: ${err.message}`
    : `Falha ao autenticar com ${contextLabel}.`;
}
