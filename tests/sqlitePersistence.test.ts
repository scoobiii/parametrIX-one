import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  Database,
  SqliteMetadataStore,
  ensureSafeSqliteInitialization,
  verifyDatabaseGitignoreLock,
  type SqlRow,
} from '../src/lib/persistence/sqlite';

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'parametrix-meta-sqlite-'));
  tempDirs.push(dir);
  return dir;
}

interface SampleItemRow extends SqlRow {
  id: number;
  name: string;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('src/lib/persistence/sqlite.ts', () => {
  it('supports typed Database.execute, Database.query, Database.queryOne, and transactions', () => {
    const dir = makeTempDir();
    const db = new Database(path.join(dir, 'data/test.db'));

    db.exec('CREATE TABLE items (id INTEGER PRIMARY KEY, name TEXT NOT NULL)');
    const insertResult = db.execute('INSERT INTO items (id, name) VALUES (?, ?)', [1, 'bracket']);
    expect(Number(insertResult.changes)).toBe(1);

    const rows = db.query<SampleItemRow>('SELECT id, name FROM items WHERE id = ?', [1]);
    expect(rows).toEqual([{ id: 1, name: 'bracket' }]);

    expect(db.query<SampleItemRow>('SELECT id, name FROM items')).toHaveLength(1);
    expect(db.queryOne<SampleItemRow>('SELECT id, name FROM items WHERE id = ?', [99])).toBeNull();
    expect(db.queryOne<SampleItemRow>('SELECT id, name FROM items')).toEqual({
      id: 1,
      name: 'bracket',
    });

    expect(() =>
      db.transaction((tx) => {
        tx.execute('INSERT INTO items (id, name) VALUES (?, ?)', [2, 'rolled-back']);
        throw new Error('force_rollback');
      }),
    ).toThrow('force_rollback');
    expect(db.query<SampleItemRow>('SELECT id, name FROM items')).toHaveLength(1);

    db.close();
  });

  it('verifies .gitignore locks against .db and .sqlite files', () => {
    const dir = makeTempDir();
    expect(verifyDatabaseGitignoreLock(dir).compliant).toBe(false);

    fs.writeFileSync(path.join(dir, '.gitignore'), '*.db\n');
    expect(verifyDatabaseGitignoreLock(dir)).toEqual({
      gitignoreExists: true,
      ignoresDb: true,
      ignoresSqlite: false,
      compliant: false,
    });

    fs.writeFileSync(path.join(dir, '.gitignore'), 'data/*.db\ndata/*.sqlite\n');
    expect(verifyDatabaseGitignoreLock(dir).compliant).toBe(true);
    expect(verifyDatabaseGitignoreLock().compliant).toBe(true);
  });

  it('validates db file extension and metadata inputs', () => {
    const dir = makeTempDir();
    expect(() => new Database(path.join(dir, 'invalid.txt'))).toThrow('.db ou .sqlite');

    const store = new SqliteMetadataStore(path.join(dir, 'data/parametrix.db'));
    expect(() => store.setMetadata('bad space', 'k', 1)).toThrow('namespace inválido');
    expect(() => store.setMetadata('app', '', 1)).toThrow('key inválido');
    expect(() => store.setMetadata('app', 'k', undefined)).toThrow('undefined');
    store.close();
  });

  it('performs transactional CRUD, batch upserts, nested savepoints, and rollback on failure', () => {
    const dir = makeTempDir();
    const dbPath = path.join(dir, 'data/parametrix.sqlite');
    const store = new SqliteMetadataStore(dbPath);
    const t0 = new Date('2026-11-20T21:00:00.000Z');

    const saved = store.setMetadata('project', 'active_sprint', { sprint: 0, status: 'ok' }, t0);
    expect(saved.sha256).toHaveLength(64);
    expect(store.getMetadata('project', 'active_sprint')?.value).toEqual({
      sprint: 0,
      status: 'ok',
    });

    store.setMetadata('project', 'active_sprint', { sprint: 0, status: 'verified' }, t0);
    expect(store.getMetadata('project', 'missing')).toBeNull();

    const batch = store.setMetadataBatch(
      [
        { namespace: 'cad', key: 'units', value: 'mm' },
        { namespace: 'cad', key: 'tolerance_um', value: 25 },
      ],
      t0,
    );
    expect(batch).toHaveLength(2);
    expect(store.listMetadata('cad')).toHaveLength(2);
    expect(store.listMetadata()).toHaveLength(3);

    expect(() =>
      store.setMetadataBatch([
        { namespace: 'cad', key: 'temp_key', value: 'should_rollback' },
        { namespace: 'cad', key: 'invalid key!', value: 'boom' },
      ]),
    ).toThrow('key inválido');
    expect(store.getMetadata('cad', 'temp_key')).toBeNull();

    store.runInTransaction(() => {
      store.setMetadata('tx', 'outer', true, t0);
      expect(() =>
        store.runInTransaction(() => {
          store.setMetadata('tx', 'inner', true, t0);
          throw new Error('inner_abort');
        }),
      ).toThrow('inner_abort');
    });
    expect(store.getMetadata('tx', 'outer')?.value).toBe(true);
    expect(store.getMetadata('tx', 'inner')).toBeNull();

    expect(store.deleteMetadata('cad', 'missing', t0)).toBe(false);
    expect(store.deleteMetadata('cad', 'units', t0)).toBe(true);
    expect(store.getMetadata('cad', 'units')).toBeNull();

    const audit = store.getAuditTrail();
    expect(audit[0]?.action).toBe('DELETE');
    expect(audit.length).toBeGreaterThanOrEqual(6);

    store.close();
  });

  it('uses default data/parametrix.db path when omitted', () => {
    const db = new Database();
    expect(db.dbPath.endsWith(path.join('data', 'parametrix.db'))).toBe(true);
    expect(db.checkIntegrity()).toBe('ok');
    db.close();

    const store = new SqliteMetadataStore();
    expect(store.dbPath.endsWith(path.join('data', 'parametrix.db'))).toBe(true);
    store.close();
  });

  it('enforces .gitignore lock and path confinement during safe initialization', () => {
    const dir = makeTempDir();

    expect(() => ensureSafeSqliteInitialization(dir)).toThrow('Inicialização SQLite bloqueada');

    fs.writeFileSync(path.join(dir, '.gitignore'), '*.db\n*.sqlite\n');
    expect(() => ensureSafeSqliteInitialization(dir, '../escape.db')).toThrow(
      'fora do diretório raiz permitido',
    );

    const initialized = ensureSafeSqliteInitialization(dir);
    expect(initialized.integrity).toBe('ok');
    expect(initialized.gitignoreLock.compliant).toBe(true);
    expect(initialized.store.countMetadata()).toBe(1);
    expect(initialized.store.getMetadata('system', 'sqlite_bootstrap')?.value).toEqual({
      dbRelativePath: 'data/parametrix.db',
      integrity: 'ok',
      nonVersionedPolicy: true,
    });
    initialized.store.close();

    const defaultInit = ensureSafeSqliteInitialization();
    expect(defaultInit.integrity).toBe('ok');
    defaultInit.store.close();
  });
});
