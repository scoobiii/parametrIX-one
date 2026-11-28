export interface PersistenceDatabaseMetric {
  storeId: string;
  label: string;
  connected: boolean;
  exists: boolean;
  sizeBytes: number;
  integrity?: string;
  metadataCount?: number;
  users?: number;
  projects?: number;
  vucLedgerEntries?: number;
}

export interface PersistenceAuditEntry {
  id: number;
  namespace: string;
  key: string;
  action: 'UPSERT' | 'DELETE';
  sha256: string;
  recordedAt: string;
}

export interface PersistenceStatusPayload {
  compliant: boolean;
  gitignoreLock: {
    gitignoreExists: boolean;
    ignoresDb: boolean;
    ignoresSqlite: boolean;
    compliant: boolean;
  };
  nodeVersion?: string;
  wsClients?: number;
  timestamp?: string;
  databases: {
    primaryDb: PersistenceDatabaseMetric;
    mirrorSqlite: PersistenceDatabaseMetric;
  };
  latestMetadataAudit: PersistenceAuditEntry[];
}

export interface FirestoreProbeInput {
  status: 'reachable' | 'offline' | 'error';
  reachable: boolean;
  latencyMs: number;
  checkedAt: string;
  detail: string;
}

export type SqliteHealthState = 'loading' | 'connected' | 'degraded' | 'offline';
export type FirestoreSyncState =
  | 'probing'
  | 'synced'
  | 'reachable-unauthenticated'
  | 'offline'
  | 'error';
export type DualPersistenceState =
  | 'checking'
  | 'dual-active'
  | 'local-only'
  | 'cloud-only'
  | 'degraded';

export interface SanitizedEngineSummary {
  storeId: string;
  label: string;
  connected: boolean;
  integrityLabel: string;
  sizeLabel: string;
  primaryMetricLabel: string;
  primaryMetricValue: number;
}

export interface SqliteHealthSummary {
  status: SqliteHealthState;
  label: string;
  detail: string;
  latencyMs: number | null;
  gitignoreCompliant: boolean;
  nodeVersion: string;
  wsClients: number;
  totalRecords: number;
  totalSizeBytes: number;
  totalSizeLabel: string;
  checkedAt: string | null;
  engines: [SanitizedEngineSummary, SanitizedEngineSummary] | [];
  auditRows: PersistenceAuditEntry[];
}

export interface FirestoreHealthSummary {
  status: FirestoreSyncState;
  label: string;
  detail: string;
  projectId: string;
  databaseId: string;
  latencyMs: number | null;
  checkedAt: string | null;
  navigatorOnline: boolean;
  authLabel: string;
  isAuthenticatedVerified: boolean;
  syncedProjectsCount: number;
  syncedDeliverablesCount: number;
  lastSyncAt: string | null;
}

export interface DualPersistenceSummary {
  status: DualPersistenceState;
  label: string;
  detail: string;
}

const LOCAL_DB_PATH_PATTERN =
  /(?:[a-zA-Z]:\\[^\s]+|\/(?:app|home|tmp|var|etc|usr|Users|data)\/[^\s]+|data\/[^\s]+|[^\s]*\.(?:db|sqlite)(?:\b|(?=\s|$)))/gi;

export function containsLocalDbPath(text: string): boolean {
  LOCAL_DB_PATH_PATTERN.lastIndex = 0;
  return LOCAL_DB_PATH_PATTERN.test(text);
}

export function redactLocalDbPaths(text: string): string {
  return text.replace(LOCAL_DB_PATH_PATTERN, '[armazenamento-local-protegido]');
}

export function formatStorageBytes(bytes: number): string {
  const safe = Number.isFinite(bytes) && bytes > 0 ? bytes : 0;
  if (safe < 1024) {
    return `${Math.round(safe)} B`;
  }
  if (safe < 1024 * 1024) {
    return `${(safe / 1024).toFixed(1)} KB`;
  }
  return `${(safe / (1024 * 1024)).toFixed(2)} MB`;
}

export function maskEmailForTelemetry(email: string | null | undefined): string | null {
  if (!email) return null;
  const trimmed = email.trim();
  const atIndex = trimmed.indexOf('@');
  if (atIndex <= 1) return trimmed;
  const local = trimmed.slice(0, atIndex);
  const domain = trimmed.slice(atIndex + 1);
  return `${local.slice(0, 2)}***@${domain}`;
}

export function summarizeSqliteHealth(input: {
  payload: PersistenceStatusPayload | null;
  loading: boolean;
  error: string | null;
  latencyMs: number | null;
}): SqliteHealthSummary {
  if (input.loading && !input.payload) {
    return {
      status: 'loading',
      label: 'Verificando SQLite...',
      detail: 'Consultando conectividade e integridade transacional local.',
      latencyMs: null,
      gitignoreCompliant: false,
      nodeVersion: 'NÃO MEDIDO',
      wsClients: 0,
      totalRecords: 0,
      totalSizeBytes: 0,
      totalSizeLabel: '0 B',
      checkedAt: null,
      engines: [],
      auditRows: [],
    };
  }

  if (input.error || !input.payload) {
    const safeErr = redactLocalDbPaths(
      input.error || 'Endpoint de persistência local indisponível.'
    );
    return {
      status: 'offline',
      label: 'SQLite Indisponível',
      detail: safeErr,
      latencyMs: input.latencyMs,
      gitignoreCompliant: false,
      nodeVersion: 'NÃO MEDIDO',
      wsClients: 0,
      totalRecords: 0,
      totalSizeBytes: 0,
      totalSizeLabel: '0 B',
      checkedAt: null,
      engines: [],
      auditRows: [],
    };
  }

  const { primaryDb, mirrorSqlite } = input.payload.databases;
  const primaryOk = primaryDb.connected && primaryDb.integrity === 'ok';
  const mirrorOk = mirrorSqlite.connected;
  const lockOk = input.payload.compliant;

  let status: SqliteHealthState = 'connected';
  let label = 'Conectado · Integridade OK';
  let detail = 'Motores SQLite transacionais operacionais e protegidos contra versionamento.';

  if (!primaryOk || !mirrorOk) {
    status = 'degraded';
    label = 'Conectividade Parcial';
    detail = 'Um dos armazenamentos SQLite locais não respondeu com integridade completa.';
  } else if (!lockOk) {
    status = 'degraded';
    label = 'Trava .gitignore Pendente';
    detail = 'Banco SQLite conectado, porém a política de bloqueio de versionamento exige revisão.';
  }

  const primaryRecords = primaryDb.metadataCount ?? 0;
  const mirrorRecords =
    (mirrorSqlite.users ?? 0) +
    (mirrorSqlite.projects ?? 0) +
    (mirrorSqlite.vucLedgerEntries ?? 0);
  const totalSizeBytes = (primaryDb.sizeBytes || 0) + (mirrorSqlite.sizeBytes || 0);

  return {
    status,
    label,
    detail: redactLocalDbPaths(detail),
    latencyMs: input.latencyMs,
    gitignoreCompliant: lockOk,
    nodeVersion: input.payload.nodeVersion || 'NÃO MEDIDO',
    wsClients: input.payload.wsClients ?? 0,
    totalRecords: primaryRecords + mirrorRecords,
    totalSizeBytes,
    totalSizeLabel: formatStorageBytes(totalSizeBytes),
    checkedAt: input.payload.timestamp ?? null,
    engines: [
      {
        storeId: redactLocalDbPaths(primaryDb.storeId),
        label: redactLocalDbPaths(primaryDb.label),
        connected: primaryOk,
        integrityLabel: primaryDb.integrity || 'NÃO MEDIDO',
        sizeLabel: formatStorageBytes(primaryDb.sizeBytes),
        primaryMetricLabel: 'Metadados transacionais',
        primaryMetricValue: primaryRecords,
      },
      {
        storeId: redactLocalDbPaths(mirrorSqlite.storeId),
        label: redactLocalDbPaths(mirrorSqlite.label),
        connected: mirrorOk,
        integrityLabel: mirrorOk ? 'ativo' : 'inativo',
        sizeLabel: formatStorageBytes(mirrorSqlite.sizeBytes),
        primaryMetricLabel: 'Registros + Ledger VUC',
        primaryMetricValue: mirrorRecords,
      },
    ],
    auditRows: input.payload.latestMetadataAudit.map((row) => ({
      ...row,
      namespace: redactLocalDbPaths(row.namespace),
      key: redactLocalDbPaths(row.key),
    })),
  };
}

export function summarizeFirestoreHealth(input: {
  projectId: string;
  databaseId: string;
  probe: FirestoreProbeInput | null;
  probing: boolean;
  navigatorOnline: boolean;
  authReady: boolean;
  isAuthenticated: boolean;
  isEmailVerified: boolean;
  userEmail: string | null | undefined;
  syncedProjectsCount: number;
  syncedDeliverablesCount: number;
  lastSyncAt: string | null;
  syncError: string | null;
}): FirestoreHealthSummary {
  const maskedEmail = maskEmailForTelemetry(input.userEmail);
  const isAuthenticatedVerified = input.isAuthenticated && input.isEmailVerified;

  let authLabel = 'Sessão local sem conta Google';
  if (!input.authReady) {
    authLabel = 'Inicializando Firebase Auth...';
  } else if (isAuthenticatedVerified) {
    authLabel = maskedEmail
      ? `Autenticado (${maskedEmail})`
      : 'Autenticado (Google verificado)';
  } else if (input.isAuthenticated) {
    authLabel = 'Conta Google com e-mail não verificado';
  }

  if (input.probing && !input.probe) {
    return {
      status: 'probing',
      label: 'Sondando Firestore...',
      detail: 'Executando verificação direta no servidor Firestore nomeado.',
      projectId: input.projectId,
      databaseId: input.databaseId,
      latencyMs: null,
      checkedAt: null,
      navigatorOnline: input.navigatorOnline,
      authLabel,
      isAuthenticatedVerified,
      syncedProjectsCount: input.syncedProjectsCount,
      syncedDeliverablesCount: input.syncedDeliverablesCount,
      lastSyncAt: input.lastSyncAt,
    };
  }

  if (input.syncError) {
    return {
      status: 'error',
      label: 'Erro de Sincronização',
      detail: redactLocalDbPaths(input.syncError),
      projectId: input.projectId,
      databaseId: input.databaseId,
      latencyMs: input.probe?.latencyMs ?? null,
      checkedAt: input.probe?.checkedAt ?? null,
      navigatorOnline: input.navigatorOnline,
      authLabel,
      isAuthenticatedVerified,
      syncedProjectsCount: input.syncedProjectsCount,
      syncedDeliverablesCount: input.syncedDeliverablesCount,
      lastSyncAt: input.lastSyncAt,
    };
  }

  if (!input.navigatorOnline || (input.probe && input.probe.status === 'offline')) {
    return {
      status: 'offline',
      label: 'Firestore Offline',
      detail:
        input.probe?.detail ||
        'Navegador sem conectividade de rede; persistência operando em modo SQLite local.',
      projectId: input.projectId,
      databaseId: input.databaseId,
      latencyMs: input.probe?.latencyMs ?? null,
      checkedAt: input.probe?.checkedAt ?? null,
      navigatorOnline: input.navigatorOnline,
      authLabel,
      isAuthenticatedVerified,
      syncedProjectsCount: input.syncedProjectsCount,
      syncedDeliverablesCount: input.syncedDeliverablesCount,
      lastSyncAt: input.lastSyncAt,
    };
  }

  if (input.probe && input.probe.status === 'error') {
    return {
      status: 'error',
      label: 'Falha na Sonda Firestore',
      detail: redactLocalDbPaths(input.probe.detail),
      projectId: input.projectId,
      databaseId: input.databaseId,
      latencyMs: input.probe.latencyMs,
      checkedAt: input.probe.checkedAt,
      navigatorOnline: input.navigatorOnline,
      authLabel,
      isAuthenticatedVerified,
      syncedProjectsCount: input.syncedProjectsCount,
      syncedDeliverablesCount: input.syncedDeliverablesCount,
      lastSyncAt: input.lastSyncAt,
    };
  }

  if (isAuthenticatedVerified) {
    return {
      status: 'synced',
      label: 'Sincronizado em Tempo Real',
      detail: input.lastSyncAt
        ? 'Listeners Firestore ativos para projetos e entregáveis isolados do usuário.'
        : 'Instância Firestore alcançável com sessão Google verificada.',
      projectId: input.projectId,
      databaseId: input.databaseId,
      latencyMs: input.probe?.latencyMs ?? null,
      checkedAt: input.probe?.checkedAt ?? null,
      navigatorOnline: input.navigatorOnline,
      authLabel,
      isAuthenticatedVerified,
      syncedProjectsCount: input.syncedProjectsCount,
      syncedDeliverablesCount: input.syncedDeliverablesCount,
      lastSyncAt: input.lastSyncAt,
    };
  }

  return {
    status: 'reachable-unauthenticated',
    label: 'Alcançável · Auth Pendente',
    detail:
      input.probe?.detail ||
      'Servidor Firestore acessível; faça login com Google para sincronizar projetos na nuvem.',
    projectId: input.projectId,
    databaseId: input.databaseId,
    latencyMs: input.probe?.latencyMs ?? null,
    checkedAt: input.probe?.checkedAt ?? null,
    navigatorOnline: input.navigatorOnline,
    authLabel,
    isAuthenticatedVerified,
    syncedProjectsCount: input.syncedProjectsCount,
    syncedDeliverablesCount: input.syncedDeliverablesCount,
    lastSyncAt: input.lastSyncAt,
  };
}

export function summarizeDualPersistence(
  sqlite: SqliteHealthSummary,
  firestore: FirestoreHealthSummary
): DualPersistenceSummary {
  if (sqlite.status === 'loading' || firestore.status === 'probing') {
    return {
      status: 'checking',
      label: 'Coletando Telemetria',
      detail: 'Executando verificações locais SQLite e sonda na instância Firestore.',
    };
  }

  const sqliteOk = sqlite.status === 'connected';
  const firestoreOnline =
    firestore.status === 'synced' || firestore.status === 'reachable-unauthenticated';

  if (sqliteOk && firestore.status === 'synced') {
    return {
      status: 'dual-active',
      label: 'Persistência Dupla Ativa',
      detail: 'SQLite local íntegro e sincronização Firestore em tempo real operacional.',
    };
  }

  if (sqliteOk && firestoreOnline) {
    return {
      status: 'dual-active',
      label: 'SQLite Ativo · Nuvem Alcançável',
      detail: 'SQLite local operacional e endpoint Firestore pronto após login Google.',
    };
  }

  if (sqliteOk) {
    return {
      status: 'local-only',
      label: 'Modo Local SQLite',
      detail: 'SQLite local íntegro; sincronização Firestore aguardando conectividade.',
    };
  }

  if (firestoreOnline) {
    return {
      status: 'cloud-only',
      label: 'Somente Nuvem',
      detail: 'Firestore acessível, mas o backend SQLite local requer atenção.',
    };
  }

  return {
    status: 'degraded',
    label: 'Persistência Degradada',
    detail: 'SQLite local e sincronização Firestore indisponíveis neste momento.',
  };
}
