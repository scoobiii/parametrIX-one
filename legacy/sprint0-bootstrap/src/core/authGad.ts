import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import type { DualSqliteStore, StoredUser } from './sqliteStore.ts';
import { sha256Hex } from './vuc.ts';

export const AUTH_PROVIDERS = ['Google', 'Microsoft', 'Oracle', 'Zoho', 'Apple', 'Email'] as const;
export type AuthProvider = (typeof AUTH_PROVIDERS)[number];

export interface LoginRequest {
  email: string;
  password: string;
  provider: AuthProvider;
  displayName?: string;
  gadConsent20Pct: boolean;
}

export interface AuthSessionView {
  token: string;
  user: {
    id: string;
    email: string;
    provider: AuthProvider;
    displayName: string;
    gadConsent20Pct: boolean;
    gadConsentAt: string;
  };
}

export function hashPassword(password: string): string {
  const salt = randomBytes(16).toString('hex');
  const derived = scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    return false;
  }
  const [salt, keyHex] = parts;
  const expectedBuf = Buffer.from(keyHex, 'hex');
  const derivedBuf = scryptSync(password, salt, 64);
  if (expectedBuf.length !== derivedBuf.length) {
    return false;
  }
  return timingSafeEqual(expectedBuf, derivedBuf);
}

export function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

export function authenticateAndRecordGad(
  store: DualSqliteStore,
  req: LoginRequest,
  now: Date = new Date(),
): AuthSessionView {
  const normalizedEmail = req.email.trim().toLowerCase();
  if (!isValidEmail(normalizedEmail)) {
    throw new Error('E-mail inválido.');
  }
  if (!AUTH_PROVIDERS.includes(req.provider)) {
    throw new Error('Provedor de autenticação inválido.');
  }
  if (req.password.length < 6) {
    throw new Error('A senha deve ter pelo menos 6 caracteres.');
  }
  if (!req.gadConsent20Pct) {
    throw new Error('É obrigatório aceitar explicitamente o termo de compartilhamento voluntário de 20% do GAD.');
  }

  const nowIso = now.toISOString();
  const existing = store.findUserByEmail(normalizedEmail);
  let userRecord: StoredUser;

  if (existing) {
    if (!verifyPassword(req.password, existing.password_hash)) {
      throw new Error('Credenciais inválidas.');
    }
    userRecord = {
      ...existing,
      provider: req.provider,
      display_name: req.displayName?.trim() || existing.display_name,
      gad_consent_20pct: 1,
      gad_consent_at: nowIso,
    };
  } else {
    const id = `usr-${sha256Hex(normalizedEmail).slice(0, 12)}`;
    userRecord = {
      id,
      email: normalizedEmail,
      provider: req.provider,
      display_name: req.displayName?.trim() || normalizedEmail.split('@')[0],
      password_hash: hashPassword(req.password),
      gad_consent_20pct: 1,
      gad_consent_at: nowIso,
      created_at: nowIso,
      firestore_synced: 0,
    };
  }

  store.upsertUser(userRecord);
  store.enqueueOutbox({
    id: `outbox-user-${userRecord.id}-${now.getTime()}`,
    collection_name: 'users',
    doc_id: userRecord.id,
    payload_json: JSON.stringify({
      id: userRecord.id,
      email: userRecord.email,
      provider: userRecord.provider,
      displayName: userRecord.display_name,
      gadConsent20Pct: true,
      gadConsentAt: userRecord.gad_consent_at,
    }),
    status: 'PENDING',
    created_at: nowIso,
    last_error: null,
  });

  const token = randomBytes(32).toString('hex');
  const tokenHash = sha256Hex(token);
  const expiresAt = new Date(now.getTime() + 24 * 60 * 60 * 1000).toISOString();

  store.createSession({
    token_hash: tokenHash,
    user_id: userRecord.id,
    expires_at: expiresAt,
    created_at: nowIso,
  });

  return {
    token,
    user: {
      id: userRecord.id,
      email: userRecord.email,
      provider: userRecord.provider as AuthProvider,
      displayName: userRecord.display_name,
      gadConsent20Pct: true,
      gadConsentAt: userRecord.gad_consent_at,
    },
  };
}

export function resolveSession(
  store: DualSqliteStore,
  token: string,
  now: Date = new Date(),
): AuthSessionView['user'] | null {
  if (!token) {
    return null;
  }
  const tokenHash = sha256Hex(token);
  const session = store.findSessionByTokenHash(tokenHash);
  if (!session) {
    return null;
  }
  if (new Date(session.expires_at).getTime() <= now.getTime()) {
    store.deleteSession(tokenHash);
    return null;
  }
  const user = store.findUserById(session.user_id);
  if (!user) {
    return null;
  }
  return {
    id: user.id,
    email: user.email,
    provider: user.provider as AuthProvider,
    displayName: user.display_name,
    gadConsent20Pct: user.gad_consent_20pct === 1,
    gadConsentAt: user.gad_consent_at,
  };
}
