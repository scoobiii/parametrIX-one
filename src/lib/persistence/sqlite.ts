import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  DatabaseSync,
  type SQLInputValue,
  type SQLOutputValue,
  type StatementResultingChanges,
} from 'node:sqlite';

export type SqlRow = Record<string, SQLOutputValue>;

export interface MetadataRecord<T = unknown> {
  namespace: string;
  key: string;
  value: T;
  sha256: string;
  updatedAt: string;
}

export interface MetadataAuditRow {
  id: number;
  namespace: string;
  key: string;
  action: 'UPSERT' | 'DELETE';
  sha256: string;
  recordedAt: string;
}

export interface MetadataBatchItem {
  namespace: string;
  key: string;
  value: unknown;
}

export interface GitignoreLockCheck {
  gitignoreExists: boolean;
  ignoresDb: boolean;
  ignoresSqlite: boolean;
  compliant: boolean;
}

interface RawMetadataRow extends SqlRow {
  namespace: string;
  meta_key: string;
  value_json: string;
  sha256: string;
  updated_at: string;
}

interface RawShaRow extends SqlRow {
  sha256: string;
}

interface RawAuditRow extends SqlRow {
  id: number;
  namespace: string;
  meta_key: string;
  action: 'UPSERT' | 'DELETE';
  sha256: string;
  recorded_at: string;
}

interface RawCountRow extends SqlRow {
  total: number;
}

interface RawIntegrityRow extends SqlRow {
  integrity_check: string;
}

export const DEFAULT_SQLITE_DB_REL_PATH = 'data/parametrix.db';

export function verifyDatabaseGitignoreLock(rootDir: string = process.cwd()): GitignoreLockCheck {
  const gitignorePath = path.join(rootDir, '.gitignore');
  if (!fs.existsSync(gitignorePath)) {
    return { gitignoreExists: false, ignoresDb: false, ignoresSqlite: false, compliant: false };
  }
  const lines = fs
    .readFileSync(gitignorePath, 'utf8')
    .split(/\r?\n/)
    .map((line) => line.trim());

  const ignoresDb = lines.some((l) => l.includes('*.db') || l.includes('parametrix.db'));
  const ignoresSqlite = lines.some((l) => l.includes('*.sqlite') || l.includes('parametrix.sqlite'));

  return {
    gitignoreExists: true,
    ignoresDb,
    ignoresSqlite,
    compliant: ignoresDb && ignoresSqlite,
  };
}

export class Database {
  public readonly dbPath: string;
  private readonly connection: DatabaseSync;
  private txDepth = 0;

  constructor(dbPath: string = path.resolve(process.cwd(), DEFAULT_SQLITE_DB_REL_PATH)) {
    if (!dbPath.endsWith('.db') && !dbPath.endsWith('.sqlite')) {
      throw new Error('Caminho do banco SQLite deve terminar em .db ou .sqlite.');
    }
    this.dbPath = dbPath;
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });

    this.connection = new DatabaseSync(dbPath);
    this.connection.exec('PRAGMA journal_mode = WAL;');
    this.connection.exec('PRAGMA foreign_keys = ON;');
  }

  public exec(sql: string): void {
    this.connection.exec(sql);
  }

  public execute(
    sql: string,
    params: readonly SQLInputValue[] = [],
  ): StatementResultingChanges {
    return this.connection.prepare(sql).run(...params);
  }

  public query<TRow extends SqlRow = SqlRow>(
    sql: string,
    params: readonly SQLInputValue[] = [],
  ): TRow[] {
    return this.connection.prepare(sql).all(...params) as TRow[];
  }

  public queryOne<TRow extends SqlRow = SqlRow>(
    sql: string,
    params: readonly SQLInputValue[] = [],
  ): TRow | null {
    const row = this.connection.prepare(sql).get(...params) as TRow | undefined;
    return row ?? null;
  }

  public transaction<T>(fn: (db: Database) => T): T {
    const isRootTx = this.txDepth === 0;
    const savepointName = `sp_db_${this.txDepth}`;

    if (isRootTx) {
      this.connection.exec('BEGIN IMMEDIATE');
    } else {
      this.connection.exec(`SAVEPOINT ${savepointName}`);
    }

    this.txDepth += 1;
    try {
      const result = fn(this);
      this.txDepth -= 1;
      if (isRootTx) {
        this.connection.exec('COMMIT');
      } else {
        this.connection.exec(`RELEASE SAVEPOINT ${savepointName}`);
      }
      return result;
    } catch (err) {
      this.txDepth -= 1;
      if (isRootTx) {
        this.connection.exec('ROLLBACK');
      } else {
        this.connection.exec(`ROLLBACK TO SAVEPOINT ${savepointName}`);
        this.connection.exec(`RELEASE SAVEPOINT ${savepointName}`);
      }
      throw err;
    }
  }

  public checkIntegrity(): string {
    const rows = this.query<RawIntegrityRow>('PRAGMA integrity_check;');
    return rows[0].integrity_check;
  }

  public close(): void {
    this.connection.close();
  }
}

function validateIdentifier(value: string, label: string): string {
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 128 || !/^[a-zA-Z0-9_.:-]+$/.test(trimmed)) {
    throw new Error(`${label} inválido: esperado identificador alfanumérico (1..128 chars).`);
  }
  return trimmed;
}

function computePayloadSha256(jsonText: string): string {
  return createHash('sha256').update(jsonText, 'utf8').digest('hex');
}

export class SqliteMetadataStore {
  public readonly dbPath: string;
  private readonly db: Database;

  constructor(dbPath: string = path.resolve(process.cwd(), DEFAULT_SQLITE_DB_REL_PATH)) {
    this.db = new Database(dbPath);
    this.dbPath = this.db.dbPath;
    this.initSchema();
  }

  private initSchema(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS app_metadata (
        namespace TEXT NOT NULL,
        meta_key TEXT NOT NULL,
        value_json TEXT NOT NULL,
        sha256 TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (namespace, meta_key)
      );

      CREATE TABLE IF NOT EXISTS app_metadata_audit (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        namespace TEXT NOT NULL,
        meta_key TEXT NOT NULL,
        action TEXT NOT NULL,
        sha256 TEXT NOT NULL,
        recorded_at TEXT NOT NULL
      );
    `);
  }

  public runInTransaction<T>(fn: () => T): T {
    return this.db.transaction(() => fn());
  }

  public setMetadata<T>(
    namespace: string,
    key: string,
    value: T,
    now: Date = new Date(),
  ): MetadataRecord<T> {
    const ns = validateIdentifier(namespace, 'namespace');
    const k = validateIdentifier(key, 'key');
    if (value === undefined) {
      throw new Error('Valor de metadado não pode ser undefined.');
    }

    const valueJson = JSON.stringify(value);
    const sha256 = computePayloadSha256(valueJson);
    const updatedAt = now.toISOString();

    return this.db.transaction((tx) => {
      tx.execute(
        `INSERT INTO app_metadata (namespace, meta_key, value_json, sha256, updated_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(namespace, meta_key) DO UPDATE SET
           value_json = excluded.value_json,
           sha256 = excluded.sha256,
           updated_at = excluded.updated_at`,
        [ns, k, valueJson, sha256, updatedAt],
      );

      tx.execute(
        `INSERT INTO app_metadata_audit (namespace, meta_key, action, sha256, recorded_at)
         VALUES (?, ?, 'UPSERT', ?, ?)`,
        [ns, k, sha256, updatedAt],
      );

      return {
        namespace: ns,
        key: k,
        value,
        sha256,
        updatedAt,
      };
    });
  }

  public setMetadataBatch(
    entries: MetadataBatchItem[],
    now: Date = new Date(),
  ): MetadataRecord<unknown>[] {
    return this.db.transaction(() =>
      entries.map((entry) => this.setMetadata(entry.namespace, entry.key, entry.value, now)),
    );
  }

  public getMetadata<T = unknown>(namespace: string, key: string): MetadataRecord<T> | null {
    const ns = validateIdentifier(namespace, 'namespace');
    const k = validateIdentifier(key, 'key');

    const row = this.db.queryOne<RawMetadataRow>(
      `SELECT namespace, meta_key, value_json, sha256, updated_at
       FROM app_metadata
       WHERE namespace = ? AND meta_key = ?`,
      [ns, k],
    );

    if (!row) {
      return null;
    }

    return {
      namespace: row.namespace,
      key: row.meta_key,
      value: JSON.parse(row.value_json) as T,
      sha256: row.sha256,
      updatedAt: row.updated_at,
    };
  }

  public listMetadata(namespace?: string): MetadataRecord<unknown>[] {
    const rows = namespace
      ? this.db.query<RawMetadataRow>(
          `SELECT namespace, meta_key, value_json, sha256, updated_at
           FROM app_metadata
           WHERE namespace = ?
           ORDER BY namespace ASC, meta_key ASC`,
          [validateIdentifier(namespace, 'namespace')],
        )
      : this.db.query<RawMetadataRow>(
          `SELECT namespace, meta_key, value_json, sha256, updated_at
           FROM app_metadata
           ORDER BY namespace ASC, meta_key ASC`,
        );

    return rows.map((row) => ({
      namespace: row.namespace,
      key: row.meta_key,
      value: JSON.parse(row.value_json) as unknown,
      sha256: row.sha256,
      updatedAt: row.updated_at,
    }));
  }

  public deleteMetadata(namespace: string, key: string, now: Date = new Date()): boolean {
    const ns = validateIdentifier(namespace, 'namespace');
    const k = validateIdentifier(key, 'key');
    const recordedAt = now.toISOString();

    return this.db.transaction((tx) => {
      const existing = tx.queryOne<RawShaRow>(
        'SELECT sha256 FROM app_metadata WHERE namespace = ? AND meta_key = ?',
        [ns, k],
      );

      if (!existing) {
        return false;
      }

      tx.execute('DELETE FROM app_metadata WHERE namespace = ? AND meta_key = ?', [ns, k]);

      tx.execute(
        `INSERT INTO app_metadata_audit (namespace, meta_key, action, sha256, recorded_at)
         VALUES (?, ?, 'DELETE', ?, ?)`,
        [ns, k, existing.sha256, recordedAt],
      );

      return true;
    });
  }

  public getAuditTrail(limit = 50): MetadataAuditRow[] {
    const boundedLimit = Math.max(1, Math.min(500, Math.trunc(limit)));
    const rows = this.db.query<RawAuditRow>(
      `SELECT id, namespace, meta_key, action, sha256, recorded_at
       FROM app_metadata_audit
       ORDER BY id DESC
       LIMIT ?`,
      [boundedLimit],
    );

    return rows.map((row) => ({
      id: row.id,
      namespace: row.namespace,
      key: row.meta_key,
      action: row.action,
      sha256: row.sha256,
      recordedAt: row.recorded_at,
    }));
  }

  public countMetadata(): number {
    const rows = this.db.query<RawCountRow>('SELECT COUNT(*) AS total FROM app_metadata');
    return rows[0].total;
  }

  public checkIntegrity(): string {
    return this.db.checkIntegrity();
  }

  public close(): void {
    this.db.close();
  }
}

export interface SafeSqliteInitResult {
  store: SqliteMetadataStore;
  gitignoreLock: GitignoreLockCheck;
  integrity: string;
}

export function ensureSafeSqliteInitialization(
  rootDir: string = process.cwd(),
  dbRelativePath: string = DEFAULT_SQLITE_DB_REL_PATH,
): SafeSqliteInitResult {
  const gitignoreLock = verifyDatabaseGitignoreLock(rootDir);
  if (!gitignoreLock.compliant) {
    throw new Error(
      'Inicialização SQLite bloqueada: .gitignore deve ignorar explicitamente arquivos físicos .db e .sqlite.',
    );
  }

  const resolvedRoot = path.resolve(rootDir);
  const resolvedDbPath = path.resolve(resolvedRoot, dbRelativePath);
  if (!resolvedDbPath.startsWith(`${resolvedRoot}${path.sep}`)) {
    throw new Error('Caminho do banco SQLite fora do diretório raiz permitido.');
  }

  const store = new SqliteMetadataStore(resolvedDbPath);
  const integrity = store.checkIntegrity();
  store.setMetadata('system', 'sqlite_bootstrap', {
    dbRelativePath,
    integrity,
    nonVersionedPolicy: true,
  });

  return {
    store,
    gitignoreLock,
    integrity,
  };
}
