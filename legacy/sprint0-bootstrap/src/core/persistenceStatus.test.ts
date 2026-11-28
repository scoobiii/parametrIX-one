import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { SqliteMetadataStore } from '../lib/persistence/sqlite.ts';
import { inspectPersistenceStatus } from './persistenceStatus.ts';
import { DualSqliteStore } from './sqliteStore.ts';

const tempDirs: string[] = [];

function makeRootAndStores() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'parametrix-persist-'));
  tempDirs.push(root);
  const store = new DualSqliteStore({
    primaryDbPath: path.join(root, 'data/parametrix.db'),
    mirrorSqlitePath: path.join(root, 'data/parametrix.sqlite'),
  });
  const metadataStore = new SqliteMetadataStore(path.join(root, 'data/parametrix.db'));
  return { root, store, metadataStore };
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('persistenceStatus', () => {
  it('reports NÃO CONFIGURADO when firebase-applet-config.json is missing', () => {
    const { root, store, metadataStore } = makeRootAndStores();
    metadataStore.setMetadata('sprint0', 'key1', { ok: true });
    const status = inspectPersistenceStatus(root, store, metadataStore);
    expect(status.sqlite.primaryExists).toBe(true);
    expect(status.sqlite.mirrorExists).toBe(true);
    expect(status.sqlite.metadataCount).toBe(1);
    expect(status.sqlite.integrityCheck).toBe('ok');
    expect(status.gitignoreLock.compliant).toBe(false);
    expect(status.firestore.configured).toBe(false);
    expect(status.firestore.status).toBe('NÃO CONFIGURADO');
    metadataStore.close();
    store.close();
  });

  it('reports CONNECTED when firebase-applet-config.json has valid projectId and firestoreDatabaseId', () => {
    const { root, store, metadataStore } = makeRootAndStores();
    fs.writeFileSync(path.join(root, '.gitignore'), '*.db\n*.sqlite\n');
    fs.writeFileSync(
      path.join(root, 'firebase-applet-config.json'),
      JSON.stringify({
        projectId: 'gen-lang-client-0641169743',
        firestoreDatabaseId: 'ai-studio-parametricforge-ac5fa4c1-e94e-4093-bf82-d61cfafbd0bd',
      }),
    );

    const status = inspectPersistenceStatus(root, store, metadataStore);
    expect(status.gitignoreLock.compliant).toBe(true);
    expect(status.firestore.configured).toBe(true);
    expect(status.firestore.status).toBe('CONNECTED');
    metadataStore.close();
    store.close();
  });

  it('reports NÃO CONFIGURADO when firebase-applet-config.json is missing required fields', () => {
    const { root, store, metadataStore } = makeRootAndStores();
    fs.writeFileSync(path.join(root, 'firebase-applet-config.json'), JSON.stringify({}));
    const status = inspectPersistenceStatus(root, store, metadataStore);
    expect(status.firestore.configured).toBe(false);
    expect(status.firestore.status).toBe('NÃO CONFIGURADO');
    metadataStore.close();
    store.close();
  });
});
