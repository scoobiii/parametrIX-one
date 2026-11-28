import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';
import { DualSqliteStore } from './sqliteStore.ts';
import { loadOrCreateEd25519KeyPair, signVucProof } from './vuc.ts';

const tempDirs: string[] = [];

function makeStore() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'parametrix-sqlite-'));
  tempDirs.push(dir);
  const primaryDbPath = path.join(dir, 'data/parametrix.db');
  const mirrorSqlitePath = path.join(dir, 'data/parametrix.sqlite');
  return {
    dir,
    store: new DualSqliteStore({ primaryDbPath, mirrorSqlitePath }),
  };
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('DualSqliteStore', () => {
  it('mirrors users, sessions, vuc proofs, and outbox to both .db and .sqlite files', () => {
    const { dir, store } = makeStore();

    expect(store.findUserByEmail('missing@example.com')).toBeNull();
    expect(store.findUserById('missing')).toBeNull();
    expect(store.findSessionByTokenHash('missing')).toBeNull();

    store.upsertUser({
      id: 'usr-1',
      email: 'eng@parametrix.io',
      provider: 'Google',
      display_name: 'Engenheiro',
      password_hash: 'salt:hash',
      gad_consent_20pct: 1,
      gad_consent_at: '2026-11-20T00:00:00.000Z',
      created_at: '2026-11-20T00:00:00.000Z',
      firestore_synced: 0,
    });

    store.upsertUser({
      id: 'usr-1',
      email: 'eng@parametrix.io',
      provider: 'Oracle',
      display_name: 'Engenheiro Atualizado',
      password_hash: 'salt:hash',
      gad_consent_20pct: 1,
      gad_consent_at: '2026-11-20T01:00:00.000Z',
      created_at: '2026-11-20T00:00:00.000Z',
      firestore_synced: 1,
    });

    expect(store.findUserByEmail('eng@parametrix.io')?.provider).toBe('Oracle');
    expect(store.findUserById('usr-1')?.display_name).toBe('Engenheiro Atualizado');

    store.createSession({
      token_hash: 'tok-1',
      user_id: 'usr-1',
      expires_at: '2026-11-21T00:00:00.000Z',
      created_at: '2026-11-20T00:00:00.000Z',
    });
    expect(store.findSessionByTokenHash('tok-1')?.user_id).toBe('usr-1');
    store.deleteSession('tok-1');
    expect(store.findSessionByTokenHash('tok-1')).toBeNull();

    const keyPair = loadOrCreateEd25519KeyPair(
      path.join(dir, 'priv.pem'),
      path.join(dir, 'pub.pem'),
    );
    const proof = signVucProof({
      operation: 'sqlite-test',
      input: { a: 1 },
      output: { b: 2 },
      commit: 'abc',
      runner: 'vitest',
      nodeVersion: 'v22.23.2',
      duracaoMs: 3,
      timestamp: '2026-11-20T00:00:00.000Z',
      keyPair,
    });
    store.saveVucProof(proof);
    expect(store.listVucProofs(5)).toHaveLength(1);

    store.enqueueOutbox({
      id: 'out-1',
      collection_name: 'vuc_proofs',
      doc_id: proof.vuc_id,
      payload_json: '{}',
      status: 'PENDING',
      created_at: '2026-11-20T00:00:00.000Z',
      last_error: null,
    });

    expect(store.getStats()).toEqual({
      usersCount: 1,
      vucProofsCount: 1,
      pendingOutboxCount: 1,
      mirrorParityOk: true,
    });

    const rawMirror = new DatabaseSync(store.paths.mirrorSqlitePath);
    rawMirror.exec('DELETE FROM users');
    rawMirror.close();
    expect(store.getStats().mirrorParityOk).toBe(false);

    store.close();
  });
});
