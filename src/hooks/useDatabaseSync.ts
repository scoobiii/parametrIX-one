import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  summarizeDualPersistence,
  summarizeFirestoreHealth,
  summarizeSqliteHealth,
  type DualPersistenceSummary,
  type FirestoreHealthSummary,
  type PersistenceStatusPayload,
  type SqliteHealthSummary,
} from '../kernel/systemHealth';
import {
  FIRESTORE_TARGET_INFO,
  probeFirestoreConnectivity,
  type FirestoreProbeResult,
} from '../services/userWorkspaceStore';

export interface DatabaseSyncHeartbeatLog {
  id: string;
  timestamp: string;
  type: 'heartbeat' | 'sync_success' | 'sync_error' | 'sqlite_ok' | 'firestore_probe';
  message: string;
  latencyMs: number | null;
}

export interface UseDatabaseSyncReturn {
  sqliteSummary: SqliteHealthSummary;
  firestoreSummary: FirestoreHealthSummary;
  dualSummary: DualPersistenceSummary;
  heartbeatLogs: DatabaseSyncHeartbeatLog[];
  isSyncing: boolean;
  lastSyncTimestamp: string | null;
  runSyncProbe: () => Promise<void>;
  safelyExecuteFirestoreMutation: <T>(
    operationName: string,
    mutationFn: () => Promise<T>,
    fallbackMessage?: string
  ) => Promise<{ success: boolean; data?: T; error?: string }>;
}

export function useDatabaseSync(options?: {
  authReady?: boolean;
  isAuthenticated?: boolean;
  isEmailVerified?: boolean;
  userEmail?: string | null;
  syncedProjectsCount?: number;
  syncedDeliverablesCount?: number;
  lastCloudSyncAt?: string | null;
  cloudSyncError?: string | null;
}): UseDatabaseSyncReturn {
  const [sqlitePayload, setSqlitePayload] = useState<PersistenceStatusPayload | null>(null);
  const [sqliteLoading, setSqliteLoading] = useState(true);
  const [sqliteError, setSqliteError] = useState<string | null>(null);
  const [sqliteLatencyMs, setSqliteLatencyMs] = useState<number | null>(null);

  const [firestoreProbe, setFirestoreProbe] = useState<FirestoreProbeResult | null>(null);
  const [firestoreProbing, setFirestoreProbing] = useState(true);
  const [navigatorOnline, setNavigatorOnline] = useState(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [isSyncing, setIsSyncing] = useState(false);
  const [lastSyncTimestamp, setLastSyncTimestamp] = useState<string | null>(null);
  const [heartbeatLogs, setHeartbeatLogs] = useState<DatabaseSyncHeartbeatLog[]>([]);

  const hasLoadedRef = useRef(false);

  const appendHeartbeatLog = useCallback(
    (type: DatabaseSyncHeartbeatLog['type'], message: string, latencyMs: number | null = null) => {
      const entry: DatabaseSyncHeartbeatLog = {
        id: `hb-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        timestamp: new Date().toISOString(),
        type,
        message,
        latencyMs,
      };
      setHeartbeatLogs((prev) => [entry, ...prev.slice(0, 49)]);
    },
    []
  );

  const notifyEcosystemFeed = useCallback(async (errorMsg: string, opName: string) => {
    try {
      await fetch('/api/sqlite/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          room: 'ecosystem-feed',
          senderId: 'system-sync-agent',
          senderName: 'Monitor Persistência Dupla',
          senderRole: 'admin',
          isAgent: true,
          content: `[Alerta Firestore Write Failure] Falha na operação "${opName}": ${errorMsg}. SQLite mantido como source of truth local prioritário.`,
        }),
      });
    } catch {
      // Fallback if network fails
    }
  }, []);

  const runSyncProbe = useCallback(async () => {
    setIsSyncing(true);
    if (!hasLoadedRef.current) {
      setSqliteLoading(true);
    }
    setFirestoreProbing(true);

    const sqliteStarted = typeof performance !== 'undefined' ? performance.now() : Date.now();
    let sqliteOk = false;
    let sqliteLat = 0;

    try {
      const resp = await fetch('/api/persistence/status', { cache: 'no-store' });
      sqliteLat = Math.max(
        1,
        Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - sqliteStarted)
      );
      setSqliteLatencyMs(sqliteLat);
      if (!resp.ok) {
        throw new Error(`HTTP ${resp.status} ao consultar status SQLite.`);
      }
      const data = (await resp.json()) as PersistenceStatusPayload;
      hasLoadedRef.current = true;
      setSqlitePayload(data);
      setSqliteError(null);
      sqliteOk = true;
      appendHeartbeatLog('sqlite_ok', 'Heartbeat SQLite local operacional (Source of Truth).', sqliteLat);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Falha ao consultar SQLite local.';
      setSqliteError(msg);
      appendHeartbeatLog('sync_error', `Falha SQLite heartbeat: ${msg}`, sqliteLat);
    } finally {
      setSqliteLoading(false);
    }

    const firestoreResult = await probeFirestoreConnectivity();
    setFirestoreProbe(firestoreResult);
    setFirestoreProbing(false);

    if (sqliteOk && firestoreResult.reachable) {
      setLastSyncTimestamp(new Date().toISOString());
      appendHeartbeatLog(
        'sync_success',
        `Heartbeat Persistência Dupla OK (SQLite local + Firestore ${firestoreResult.latencyMs}ms).`,
        firestoreResult.latencyMs
      );
    } else {
      appendHeartbeatLog(
        'firestore_probe',
        `Sonda Firestore concluída: status=${firestoreResult.status} (${firestoreResult.detail})`,
        firestoreResult.latencyMs
      );
    }

    setIsSyncing(false);
  }, [appendHeartbeatLog]);

  useEffect(() => {
    void runSyncProbe();
    const heartbeatTimer = window.setInterval(() => {
      void runSyncProbe();
    }, 25000);

    const handleOnline = () => {
      setNavigatorOnline(true);
      void runSyncProbe();
    };
    const handleOffline = () => {
      setNavigatorOnline(false);
      appendHeartbeatLog('sync_error', 'Navegador offline detectado; SQLite operando isolado.');
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.clearInterval(heartbeatTimer);
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [runSyncProbe, appendHeartbeatLog]);

  const safelyExecuteFirestoreMutation = useCallback(
    async <T>(
      operationName: string,
      mutationFn: () => Promise<T>,
      fallbackMessage = 'Operação Firestore falhou.'
    ): Promise<{ success: boolean; data?: T; error?: string }> => {
      appendHeartbeatLog('heartbeat', `Executando mutação cloud: ${operationName}`);
      try {
        const data = await mutationFn();
        setLastSyncTimestamp(new Date().toISOString());
        appendHeartbeatLog('sync_success', `Mutação Firestore "${operationName}" executada com sucesso.`);
        return { success: true, data };
      } catch (err) {
        const errMsg = err instanceof Error ? err.message : String(err);
        appendHeartbeatLog('sync_error', `Falha de gravação Firestore em "${operationName}": ${errMsg}`);
        await notifyEcosystemFeed(errMsg, operationName);
        return { success: false, error: `${fallbackMessage} (${errMsg})` };
      }
    },
    [appendHeartbeatLog, notifyEcosystemFeed]
  );

  const sqliteSummary = useMemo(
    () =>
      summarizeSqliteHealth({
        payload: sqlitePayload,
        loading: sqliteLoading,
        error: sqliteError,
        latencyMs: sqliteLatencyMs,
      }),
    [sqlitePayload, sqliteLoading, sqliteError, sqliteLatencyMs]
  );

  const firestoreSummary = useMemo(
    () =>
      summarizeFirestoreHealth({
        projectId: FIRESTORE_TARGET_INFO.projectId,
        databaseId: FIRESTORE_TARGET_INFO.databaseId,
        probe: firestoreProbe,
        probing: firestoreProbing,
        navigatorOnline,
        authReady: options?.authReady ?? true,
        isAuthenticated: options?.isAuthenticated ?? false,
        isEmailVerified: options?.isEmailVerified ?? false,
        userEmail: options?.userEmail,
        syncedProjectsCount: options?.syncedProjectsCount ?? 0,
        syncedDeliverablesCount: options?.syncedDeliverablesCount ?? 0,
        lastSyncAt: lastSyncTimestamp || options?.lastCloudSyncAt || null,
        syncError: options?.cloudSyncError || null,
      }),
    [
      firestoreProbe,
      firestoreProbing,
      navigatorOnline,
      options?.authReady,
      options?.isAuthenticated,
      options?.isEmailVerified,
      options?.userEmail,
      options?.syncedProjectsCount,
      options?.syncedDeliverablesCount,
      options?.lastCloudSyncAt,
      options?.cloudSyncError,
      lastSyncTimestamp,
    ]
  );

  const dualSummary = useMemo(
    () => summarizeDualPersistence(sqliteSummary, firestoreSummary),
    [sqliteSummary, firestoreSummary]
  );

  return {
    sqliteSummary,
    firestoreSummary,
    dualSummary,
    heartbeatLogs,
    isSyncing,
    lastSyncTimestamp,
    runSyncProbe,
    safelyExecuteFirestoreMutation,
  };
}
