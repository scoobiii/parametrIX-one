import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  authenticateAndRecordGad,
  hashPassword,
  isValidEmail,
  resolveSession,
  verifyPassword,
  type AuthProvider,
} from './authGad.ts';
import { DualSqliteStore } from './sqliteStore.ts';

const tempDirs: string[] = [];

function makeStore() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'parametrix-auth-'));
  tempDirs.push(dir);
  return new DualSqliteStore({
    primaryDbPath: path.join(dir, 'parametrix.db'),
    mirrorSqlitePath: path.join(dir, 'parametrix.sqlite'),
  });
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('authGad module', () => {
  it('validates emails and password hashes', () => {
    expect(isValidEmail('user@example.com')).toBe(true);
    expect(isValidEmail('invalid-email')).toBe(false);

    const hashed = hashPassword('segredo123');
    expect(verifyPassword('segredo123', hashed)).toBe(true);
    expect(verifyPassword('errada123', hashed)).toBe(false);
    expect(verifyPassword('segredo123', 'malformed')).toBe(false);
    expect(verifyPassword('segredo123', 'abcd:ef')).toBe(false);
  });

  it('rejects invalid login inputs and missing 20% GAD consent', () => {
    const store = makeStore();

    expect(() =>
      authenticateAndRecordGad(store, {
        email: 'bad',
        password: 'password123',
        provider: 'Google',
        gadConsent20Pct: true,
      }),
    ).toThrow('E-mail inválido.');

    expect(() =>
      authenticateAndRecordGad(store, {
        email: 'a@b.com',
        password: 'password123',
        provider: 'Unknown' as AuthProvider,
        gadConsent20Pct: true,
      }),
    ).toThrow('Provedor de autenticação inválido.');

    expect(() =>
      authenticateAndRecordGad(store, {
        email: 'a@b.com',
        password: '123',
        provider: 'Email',
        gadConsent20Pct: true,
      }),
    ).toThrow('A senha deve ter pelo menos 6 caracteres.');

    expect(() =>
      authenticateAndRecordGad(store, {
        email: 'a@b.com',
        password: 'password123',
        provider: 'Apple',
        gadConsent20Pct: false,
      }),
    ).toThrow('20% do GAD');

    store.close();
  });

  it('registers, authenticates, resolves, and expires sessions cleanly', () => {
    const store = makeStore();
    const t0 = new Date('2026-11-20T10:00:00.000Z');

    const created = authenticateAndRecordGad(
      store,
      {
        email: 'Engenheiro@Parametrix.com',
        password: 'password123',
        provider: 'Microsoft',
        gadConsent20Pct: true,
      },
      t0,
    );
    expect(created.user.email).toBe('engenheiro@parametrix.com');
    expect(created.user.displayName).toBe('engenheiro');
    expect(created.user.gadConsent20Pct).toBe(true);

    expect(() =>
      authenticateAndRecordGad(store, {
        email: 'engenheiro@parametrix.com',
        password: 'wrongpassword',
        provider: 'Microsoft',
        gadConsent20Pct: true,
      }),
    ).toThrow('Credenciais inválidas.');

    const updated = authenticateAndRecordGad(
      store,
      {
        email: 'engenheiro@parametrix.com',
        password: 'password123',
        provider: 'Zoho',
        displayName: 'Lead CAD',
        gadConsent20Pct: true,
      },
      t0,
    );
    expect(updated.user.displayName).toBe('Lead CAD');
    expect(updated.user.provider).toBe('Zoho');

    const retainedName = authenticateAndRecordGad(
      store,
      {
        email: 'engenheiro@parametrix.com',
        password: 'password123',
        provider: 'Google',
        gadConsent20Pct: true,
      },
      t0,
    );
    expect(retainedName.user.displayName).toBe('Lead CAD');

    expect(resolveSession(store, '', t0)).toBeNull();
    expect(resolveSession(store, 'unknown-token', t0)).toBeNull();
    expect(resolveSession(store, updated.token, t0)?.displayName).toBe('Lead CAD');

    const afterExpiry = new Date('2026-11-22T10:00:00.000Z');
    expect(resolveSession(store, updated.token, afterExpiry)).toBeNull();

    const orphan = authenticateAndRecordGad(
      store,
      {
        email: 'orphan@parametrix.com',
        password: 'password123',
        provider: 'Oracle',
        displayName: 'Orphan',
        gadConsent20Pct: true,
      },
      t0,
    );
    store.deleteSession('nonexistent');
    // Simulate missing user while session exists
    const storeInternals = store as unknown as { connections: Array<{ exec: (sql: string) => void }> };
    storeInternals.connections[0].exec("DELETE FROM users WHERE email = 'orphan@parametrix.com'");
    expect(resolveSession(store, orphan.token, t0)).toBeNull();

    store.close();
  });
});
