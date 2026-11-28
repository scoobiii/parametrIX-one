import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { VucProofRecord } from './vuc.ts';

export interface StoredUser {
  id: string;
  email: string;
  provider: string;
  display_name: string;
  password_hash: string;
  gad_consent_20pct: number;
  gad_consent_at: string;
  created_at: string;
  firestore_synced: number;
}

export interface StoredSession {
  token_hash: string;
  user_id: string;
  expires_at: string;
  created_at: string;
}

export interface OutboxEntry {
  id: string;
  collection_name: string;
  doc_id: string;
  payload_json: string;
  status: 'PENDING' | 'SYNCED' | 'FAILED';
  created_at: string;
  last_error: string | null;
}

export interface DualSqlitePaths {
  primaryDbPath: string;
  mirrorSqlitePath: string;
}

export class DualSqliteStore {
  private readonly connections: [DatabaseSync, DatabaseSync];
  public readonly paths: DualSqlitePaths;

  constructor(paths: DualSqlitePaths) {
    this.paths = paths;
    fs.mkdirSync(path.dirname(paths.primaryDbPath), { recursive: true });
    fs.mkdirSync(path.dirname(paths.mirrorSqlitePath), { recursive: true });

    const dbPrimary = new DatabaseSync(paths.primaryDbPath);
    const dbMirror = new DatabaseSync(paths.mirrorSqlitePath);
    this.connections = [dbPrimary, dbMirror];

    this.initSchema();
  }

  private initSchema(): void {
    const schemaSql = `
      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        email TEXT UNIQUE NOT NULL,
        provider TEXT NOT NULL,
        display_name TEXT NOT NULL,
        password_hash TEXT NOT NULL,
        gad_consent_20pct INTEGER NOT NULL,
        gad_consent_at TEXT NOT NULL,
        created_at TEXT NOT NULL,
        firestore_synced INTEGER NOT NULL DEFAULT 0
      );

      CREATE TABLE IF NOT EXISTS sessions (
        token_hash TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS vuc_proofs (
        vuc_id TEXT PRIMARY KEY,
        operation TEXT NOT NULL,
        hash_input TEXT NOT NULL,
        hash_output TEXT NOT NULL,
        hash_processo TEXT NOT NULL,
        payload_assinado TEXT NOT NULL,
        signature TEXT NOT NULL,
        public_key_pem TEXT NOT NULL,
        status TEXT NOT NULL,
        commit_hash TEXT NOT NULL,
        runner TEXT NOT NULL,
        duracao_ms INTEGER NOT NULL,
        timestamp TEXT NOT NULL,
        firestore_synced INTEGER NOT NULL DEFAULT 0
      );

      CREATE TABLE IF NOT EXISTS sync_outbox (
        id TEXT PRIMARY KEY,
        collection_name TEXT NOT NULL,
        doc_id TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        status TEXT NOT NULL,
        created_at TEXT NOT NULL,
        last_error TEXT
      );
    `;

    for (const db of this.connections) {
      db.exec(schemaSql);
    }
  }

  private runBoth(sql: string, params: Array<string | number | null>): void {
    for (const db of this.connections) {
      db.prepare(sql).run(...params);
    }
  }

  public upsertUser(user: StoredUser): void {
    const sql = `
      INSERT INTO users (
        id, email, provider, display_name, password_hash,
        gad_consent_20pct, gad_consent_at, created_at, firestore_synced
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(email) DO UPDATE SET
        provider = excluded.provider,
        display_name = excluded.display_name,
        password_hash = excluded.password_hash,
        gad_consent_20pct = excluded.gad_consent_20pct,
        gad_consent_at = excluded.gad_consent_at,
        firestore_synced = excluded.firestore_synced
    `;
    this.runBoth(sql, [
      user.id,
      user.email,
      user.provider,
      user.display_name,
      user.password_hash,
      user.gad_consent_20pct,
      user.gad_consent_at,
      user.created_at,
      user.firestore_synced,
    ]);
  }

  public findUserByEmail(email: string): StoredUser | null {
    const row = this.connections[0]
      .prepare('SELECT * FROM users WHERE email = ?')
      .get(email) as StoredUser | undefined;
    return row ?? null;
  }

  public findUserById(id: string): StoredUser | null {
    const row = this.connections[0]
      .prepare('SELECT * FROM users WHERE id = ?')
      .get(id) as StoredUser | undefined;
    return row ?? null;
  }

  public createSession(session: StoredSession): void {
    const sql = `
      INSERT INTO sessions (token_hash, user_id, expires_at, created_at)
      VALUES (?, ?, ?, ?)
    `;
    this.runBoth(sql, [
      session.token_hash,
      session.user_id,
      session.expires_at,
      session.created_at,
    ]);
  }

  public findSessionByTokenHash(tokenHash: string): StoredSession | null {
    const row = this.connections[0]
      .prepare('SELECT * FROM sessions WHERE token_hash = ?')
      .get(tokenHash) as StoredSession | undefined;
    return row ?? null;
  }

  public deleteSession(tokenHash: string): void {
    this.runBoth('DELETE FROM sessions WHERE token_hash = ?', [tokenHash]);
  }

  public saveVucProof(proof: VucProofRecord): void {
    const sql = `
      INSERT OR REPLACE INTO vuc_proofs (
        vuc_id, operation, hash_input, hash_output, hash_processo,
        payload_assinado, signature, public_key_pem, status, commit_hash,
        runner, duracao_ms, timestamp, firestore_synced
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)
    `;
    this.runBoth(sql, [
      proof.vuc_id,
      proof.operation,
      proof.hash_input,
      proof.hash_output,
      proof.hash_processo,
      proof.payload_assinado,
      proof.signature,
      proof.public_key_pem,
      proof.status,
      proof.commit,
      proof.runner,
      proof.duracao_ms,
      proof.timestamp,
    ]);
  }

  public listVucProofs(limit: number): VucProofRecord[] {
    const rows = this.connections[0]
      .prepare(
        `SELECT vuc_id, operation, hash_input, hash_output, hash_processo,
                payload_assinado, signature, public_key_pem, status,
                commit_hash AS "commit", runner, duracao_ms, timestamp
         FROM vuc_proofs
         ORDER BY timestamp DESC
         LIMIT ?`,
      )
      .all(limit) as Array<Omit<VucProofRecord, 'algorithm'>>;

    return rows.map((row) => ({
      ...row,
      algorithm: 'Ed25519',
    }));
  }

  public enqueueOutbox(entry: OutboxEntry): void {
    const sql = `
      INSERT OR REPLACE INTO sync_outbox (
        id, collection_name, doc_id, payload_json, status, created_at, last_error
      ) VALUES (?, ?, ?, ?, ?, ?, ?)
    `;
    this.runBoth(sql, [
      entry.id,
      entry.collection_name,
      entry.doc_id,
      entry.payload_json,
      entry.status,
      entry.created_at,
      entry.last_error,
    ]);
  }

  public getStats(): {
    usersCount: number;
    vucProofsCount: number;
    pendingOutboxCount: number;
    mirrorParityOk: boolean;
  } {
    const primaryUsers = this.connections[0].prepare('SELECT COUNT(*) AS c FROM users').get() as { c: number };
    const mirrorUsers = this.connections[1].prepare('SELECT COUNT(*) AS c FROM users').get() as { c: number };
    const primaryProofs = this.connections[0].prepare('SELECT COUNT(*) AS c FROM vuc_proofs').get() as { c: number };
    const mirrorProofs = this.connections[1].prepare('SELECT COUNT(*) AS c FROM vuc_proofs').get() as { c: number };
    const pendingOutbox = this.connections[0]
      .prepare("SELECT COUNT(*) AS c FROM sync_outbox WHERE status = 'PENDING'")
      .get() as { c: number };

    return {
      usersCount: primaryUsers.c,
      vucProofsCount: primaryProofs.c,
      pendingOutboxCount: pendingOutbox.c,
      mirrorParityOk: primaryUsers.c === mirrorUsers.c && primaryProofs.c === mirrorProofs.c,
    };
  }

  public close(): void {
    for (const db of this.connections) {
      db.close();
    }
  }
}
