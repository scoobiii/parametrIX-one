import { describe, expect, it } from 'vitest';
import {
  containsLocalDbPath,
  formatStorageBytes,
  maskEmailForTelemetry,
  redactLocalDbPaths,
  summarizeDualPersistence,
  summarizeFirestoreHealth,
  summarizeSqliteHealth,
  type PersistenceStatusPayload,
} from '../src/kernel/systemHealth';

function makeValidPersistencePayload(
  overrides: Partial<PersistenceStatusPayload> = {}
): PersistenceStatusPayload {
  return {
    compliant: true,
    gitignoreLock: {
      gitignoreExists: true,
      ignoresDb: true,
      ignoresSqlite: true,
      compliant: true,
    },
    nodeVersion: 'v22.23.4',
    wsClients: 2,
    timestamp: '2026-11-21T05:45:00.000Z',
    databases: {
      primaryDb: {
        storeId: 'sqlite-metadata',
        label: 'SQLite Metadados & Auditoria',
        connected: true,
        exists: true,
        sizeBytes: 86016,
        integrity: 'ok',
        metadataCount: 4,
      },
      mirrorSqlite: {
        storeId: 'sqlite-workspace',
        label: 'SQLite Ecossistema & VUC',
        connected: true,
        exists: true,
        sizeBytes: 69632,
        users: 1,
        projects: 2,
        vucLedgerEntries: 3,
      },
    },
    latestMetadataAudit: [
      {
        id: 1,
        namespace: 'system',
        key: 'sqlite_bootstrap',
        action: 'UPSERT',
        sha256: '7c0b0da64db9830e4b9eb71d550c7788',
        recordedAt: '2026-11-21T05:45:00.000Z',
      },
    ],
    ...overrides,
  };
}

describe('src/kernel/systemHealth.ts', () => {
  it('detects and redacts local database file paths strictly', () => {
    expect(containsLocalDbPath('data/parametrix.db')).toBe(true);
    expect(containsLocalDbPath('/app/applet/data/parametrix.sqlite')).toBe(true);
    expect(containsLocalDbPath('C:\\repo\\data\\test.db')).toBe(true);
    expect(containsLocalDbPath('SQLite Metadados & Auditoria')).toBe(false);

    const redacted = redactLocalDbPaths(
      'Erro ao abrir data/parametrix.db e /app/applet/data/parametrix.sqlite'
    );
    expect(redacted).not.toContain('parametrix.db');
    expect(redacted).not.toContain('parametrix.sqlite');
    expect(redacted).not.toContain('data/');
    expect(redacted).toContain('[armazenamento-local-protegido]');
  });

  it('formats storage sizes deterministically and masks user emails', () => {
    expect(formatStorageBytes(-5)).toBe('0 B');
    expect(formatStorageBytes(512)).toBe('512 B');
    expect(formatStorageBytes(2048)).toBe('2.0 KB');
    expect(formatStorageBytes(2 * 1024 * 1024)).toBe('2.00 MB');

    expect(maskEmailForTelemetry(null)).toBeNull();
    expect(maskEmailForTelemetry('a@b.com')).toBe('a@b.com');
    expect(maskEmailForTelemetry('sobrinhoSJ@gmail.com')).toBe('so***@gmail.com');
  });

  it('summarizes SQLite loading, offline, degraded, and healthy states without exposing file paths', () => {
    const loading = summarizeSqliteHealth({
      payload: null,
      loading: true,
      error: null,
      latencyMs: null,
    });
    expect(loading.status).toBe('loading');
    expect(loading.engines).toHaveLength(0);

    const offline = summarizeSqliteHealth({
      payload: null,
      loading: false,
      error: 'ENOENT em /app/applet/data/parametrix.db',
      latencyMs: 12,
    });
    expect(offline.status).toBe('offline');
    expect(offline.detail).not.toContain('parametrix.db');
    expect(offline.detail).not.toContain('/app/applet');

    const fallbackOffline = summarizeSqliteHealth({
      payload: null,
      loading: false,
      error: null,
      latencyMs: null,
    });
    expect(fallbackOffline.status).toBe('offline');
    expect(fallbackOffline.detail).toContain('indisponível');

    const partialDb = makeValidPersistencePayload();
    partialDb.databases.mirrorSqlite.connected = false;
    partialDb.databases.primaryDb.integrity = undefined;
    partialDb.databases.primaryDb.metadataCount = undefined;
    partialDb.databases.mirrorSqlite.users = undefined;
    partialDb.databases.mirrorSqlite.projects = undefined;
    partialDb.databases.mirrorSqlite.vucLedgerEntries = undefined;
    partialDb.databases.primaryDb.sizeBytes = 0;
    partialDb.databases.mirrorSqlite.sizeBytes = 0;
    const degradedDb = summarizeSqliteHealth({
      payload: partialDb,
      loading: false,
      error: null,
      latencyMs: 4,
    });
    expect(degradedDb.status).toBe('degraded');
    expect(degradedDb.engines[0]?.integrityLabel).toBe('NÃO MEDIDO');
    expect(degradedDb.engines[1]?.integrityLabel).toBe('inativo');

    const unlocked = makeValidPersistencePayload({
      compliant: false,
      nodeVersion: undefined,
      wsClients: undefined,
      timestamp: undefined,
    });
    const degradedLock = summarizeSqliteHealth({
      payload: unlocked,
      loading: false,
      error: null,
      latencyMs: 5,
    });
    expect(degradedLock.status).toBe('degraded');
    expect(degradedLock.label).toContain('.gitignore');
    expect(degradedLock.nodeVersion).toBe('NÃO MEDIDO');

    const healthy = summarizeSqliteHealth({
      payload: makeValidPersistencePayload(),
      loading: false,
      error: null,
      latencyMs: 3,
    });
    expect(healthy.status).toBe('connected');
    expect(healthy.totalRecords).toBe(10);
    expect(healthy.engines).toHaveLength(2);
    expect(JSON.stringify(healthy)).not.toMatch(/parametrix\.db|parametrix\.sqlite/i);
  });

  it('summarizes Firestore synchronization states across probing, auth, synced, offline, and error paths', () => {
    const base = {
      projectId: 'gen-lang-client-0641169743',
      databaseId: 'ai-studio-parametricforge-ac5fa4c1-e94e-4093-bf82-d61cfafbd0bd',
      probe: {
        status: 'reachable' as const,
        reachable: true,
        latencyMs: 48,
        checkedAt: '2026-11-21T05:45:01.000Z',
        detail: 'Servidor Firestore online (regras de segurança ativas).',
      },
      probing: false,
      navigatorOnline: true,
      authReady: true,
      isAuthenticated: false,
      isEmailVerified: false,
      userEmail: null,
      syncedProjectsCount: 0,
      syncedDeliverablesCount: 0,
      lastSyncAt: null,
      syncError: null,
    };

    const probing = summarizeFirestoreHealth({
      ...base,
      authReady: false,
      probe: null,
      probing: true,
    });
    expect(probing.status).toBe('probing');
    expect(probing.authLabel).toContain('Inicializando');

    const unverified = summarizeFirestoreHealth({
      ...base,
      isAuthenticated: true,
      isEmailVerified: false,
    });
    expect(unverified.status).toBe('reachable-unauthenticated');
    expect(unverified.authLabel).toContain('não verificado');

    const reachableNoProbeDetail = summarizeFirestoreHealth({
      ...base,
      probe: null,
    });
    expect(reachableNoProbeDetail.status).toBe('reachable-unauthenticated');

    const syncedNoEmail = summarizeFirestoreHealth({
      ...base,
      isAuthenticated: true,
      isEmailVerified: true,
      userEmail: null,
      syncedProjectsCount: 3,
      syncedDeliverablesCount: 5,
      lastSyncAt: '2026-11-21T05:45:05.000Z',
    });
    expect(syncedNoEmail.status).toBe('synced');
    expect(syncedNoEmail.authLabel).toContain('Google verificado');

    const syncedWithEmail = summarizeFirestoreHealth({
      ...base,
      isAuthenticated: true,
      isEmailVerified: true,
      userEmail: 'sobrinhoSJ@gmail.com',
      lastSyncAt: null,
      probe: null,
    });
    expect(syncedWithEmail.status).toBe('synced');
    expect(syncedWithEmail.authLabel).toContain('so***@gmail.com');

    const offlineBrowser = summarizeFirestoreHealth({
      ...base,
      navigatorOnline: false,
      probe: null,
    });
    expect(offlineBrowser.status).toBe('offline');

    const offlineProbe = summarizeFirestoreHealth({
      ...base,
      probe: {
        status: 'offline',
        reachable: false,
        latencyMs: 120,
        checkedAt: '2026-11-21T05:45:01.000Z',
        detail: 'Cliente offline.',
      },
    });
    expect(offlineProbe.status).toBe('offline');

    const probeError = summarizeFirestoreHealth({
      ...base,
      probe: {
        status: 'error',
        reachable: false,
        latencyMs: 90,
        checkedAt: '2026-11-21T05:45:01.000Z',
        detail: 'Erro ao consultar endpoint',
      },
    });
    expect(probeError.status).toBe('error');

    const syncError = summarizeFirestoreHealth({
      ...base,
      syncError: 'Falha de permissão em users/123',
      probe: null,
    });
    expect(syncError.status).toBe('error');
  });

  it('computes dual-persistence overview for every SQLite + Firestore combination', () => {
    const sqliteLoading = summarizeSqliteHealth({
      payload: null,
      loading: true,
      error: null,
      latencyMs: null,
    });
    const sqliteOk = summarizeSqliteHealth({
      payload: makeValidPersistencePayload(),
      loading: false,
      error: null,
      latencyMs: 2,
    });
    const sqliteOff = summarizeSqliteHealth({
      payload: null,
      loading: false,
      error: 'Indisponível',
      latencyMs: null,
    });

    const fsBase = {
      projectId: 'p',
      databaseId: 'd',
      probe: {
        status: 'reachable' as const,
        reachable: true,
        latencyMs: 25,
        checkedAt: '2026-11-21T05:45:01.000Z',
        detail: 'OK',
      },
      probing: false,
      navigatorOnline: true,
      authReady: true,
      isAuthenticated: true,
      isEmailVerified: true,
      userEmail: 'eng@parametrix.local',
      syncedProjectsCount: 1,
      syncedDeliverablesCount: 2,
      lastSyncAt: '2026-11-21T05:45:01.000Z',
      syncError: null,
    };

    const fsSynced = summarizeFirestoreHealth(fsBase);
    const fsUnauth = summarizeFirestoreHealth({ ...fsBase, isAuthenticated: false });
    const fsOffline = summarizeFirestoreHealth({ ...fsBase, navigatorOnline: false, probe: null });

    expect(summarizeDualPersistence(sqliteLoading, fsSynced).status).toBe('checking');
    expect(summarizeDualPersistence(sqliteOk, fsSynced).status).toBe('dual-active');
    expect(summarizeDualPersistence(sqliteOk, fsUnauth).status).toBe('dual-active');
    expect(summarizeDualPersistence(sqliteOk, fsOffline).status).toBe('local-only');
    expect(summarizeDualPersistence(sqliteOff, fsSynced).status).toBe('cloud-only');
    expect(summarizeDualPersistence(sqliteOff, fsOffline).status).toBe('degraded');
  });
});
