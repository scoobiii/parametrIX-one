import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Cloud,
  Database,
  LogIn,
  RefreshCw,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import {
  summarizeDualPersistence,
  summarizeFirestoreHealth,
  summarizeSqliteHealth,
  type PersistenceStatusPayload,
} from '../kernel/systemHealth';
import {
  FIRESTORE_TARGET_INFO,
  probeFirestoreConnectivity,
  type FirestoreProbeResult,
} from '../services/userWorkspaceStore';

interface SystemHealthPanelProps {
  authReady: boolean;
  isAuthenticated: boolean;
  isEmailVerified: boolean;
  userEmail?: string | null;
  syncedProjectsCount: number;
  syncedDeliverablesCount: number;
  lastCloudSyncAt: string | null;
  cloudSyncError: string | null;
  onSignInGoogle: () => Promise<void>;
  authBusy?: boolean;
}

function formatIsoTime(iso: string | null): string {
  if (!iso) return 'NÃO MEDIDO';
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return 'NÃO MEDIDO';
  return parsed.toLocaleTimeString('pt-BR', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function StatusIndicator({
  tone,
  label,
}: {
  tone: 'ok' | 'warn' | 'error' | 'neutral';
  label: string;
}) {
  if (tone === 'ok') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-400">
        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
        <span>{label}</span>
      </span>
    );
  }
  if (tone === 'warn') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-400">
        <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
        <span>{label}</span>
      </span>
    );
  }
  if (tone === 'error') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-rose-400">
        <XCircle className="w-3.5 h-3.5 shrink-0" />
        <span>{label}</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-sky-400">
      <RefreshCw className="w-3.5 h-3.5 shrink-0 animate-spin" />
      <span>{label}</span>
    </span>
  );
}

export const SystemHealthPanel: React.FC<SystemHealthPanelProps> = ({
  authReady,
  isAuthenticated,
  isEmailVerified,
  userEmail,
  syncedProjectsCount,
  syncedDeliverablesCount,
  lastCloudSyncAt,
  cloudSyncError,
  onSignInGoogle,
  authBusy = false,
}) => {
  const [sqlitePayload, setSqlitePayload] = useState<PersistenceStatusPayload | null>(null);
  const [sqliteLoading, setSqliteLoading] = useState(true);
  const [sqliteError, setSqliteError] = useState<string | null>(null);
  const [sqliteLatencyMs, setSqliteLatencyMs] = useState<number | null>(null);

  const [firestoreProbe, setFirestoreProbe] = useState<FirestoreProbeResult | null>(null);
  const [firestoreProbing, setFirestoreProbing] = useState(true);
  const [navigatorOnline, setNavigatorOnline] = useState(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [refreshing, setRefreshing] = useState(false);
  const hasLoadedSqliteRef = useRef(false);

  const runDiagnostics = useCallback(async () => {
    setRefreshing(true);
    if (!hasLoadedSqliteRef.current) {
      setSqliteLoading(true);
    }
    setFirestoreProbing(true);

    const sqlitePromise = (async () => {
      const startedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
      try {
        const resp = await fetch('/api/persistence/status', { cache: 'no-store' });
        const elapsed = Math.max(
          1,
          Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - startedAt)
        );
        setSqliteLatencyMs(elapsed);
        if (!resp.ok) {
          throw new Error(`HTTP ${resp.status} ao consultar status de persistência.`);
        }
        const data = (await resp.json()) as PersistenceStatusPayload;
        hasLoadedSqliteRef.current = true;
        setSqlitePayload(data);
        setSqliteError(null);
      } catch (err) {
        setSqliteError(
          err instanceof Error ? err.message : 'Falha de rede ao consultar SQLite local.'
        );
      } finally {
        setSqliteLoading(false);
      }
    })();

    const firestorePromise = (async () => {
      try {
        const result = await probeFirestoreConnectivity();
        setFirestoreProbe(result);
      } finally {
        setFirestoreProbing(false);
      }
    })();

    await Promise.all([sqlitePromise, firestorePromise]);
    setRefreshing(false);
  }, []);

  useEffect(() => {
    void runDiagnostics();
    const timer = window.setInterval(() => {
      void runDiagnostics();
    }, 30000);

    const handleOnline = () => {
      setNavigatorOnline(true);
      void runDiagnostics();
    };
    const handleOffline = () => {
      setNavigatorOnline(false);
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [runDiagnostics]);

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
        authReady,
        isAuthenticated,
        isEmailVerified,
        userEmail,
        syncedProjectsCount,
        syncedDeliverablesCount,
        lastSyncAt: lastCloudSyncAt,
        syncError: cloudSyncError,
      }),
    [
      firestoreProbe,
      firestoreProbing,
      navigatorOnline,
      authReady,
      isAuthenticated,
      isEmailVerified,
      userEmail,
      syncedProjectsCount,
      syncedDeliverablesCount,
      lastCloudSyncAt,
      cloudSyncError,
    ]
  );

  const dualSummary = useMemo(
    () => summarizeDualPersistence(sqliteSummary, firestoreSummary),
    [sqliteSummary, firestoreSummary]
  );

  const dualTone =
    dualSummary.status === 'dual-active'
      ? 'ok'
      : dualSummary.status === 'checking'
        ? 'neutral'
        : dualSummary.status === 'degraded'
          ? 'error'
          : 'warn';

  const sqliteTone =
    sqliteSummary.status === 'connected'
      ? 'ok'
      : sqliteSummary.status === 'loading'
        ? 'neutral'
        : sqliteSummary.status === 'degraded'
          ? 'warn'
          : 'error';

  const firestoreTone =
    firestoreSummary.status === 'synced'
      ? 'ok'
      : firestoreSummary.status === 'probing'
        ? 'neutral'
        : firestoreSummary.status === 'reachable-unauthenticated'
          ? 'warn'
          : 'error';

  return (
    <section
      aria-label="System Health — SQLite e Firestore"
      data-testid="system-health-panel"
      className="space-y-4"
    >
      {/* Top Section Header & Primary Action */}
      <div className="bg-[#111620] border border-white/10 rounded-xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1 min-w-0">
          <h2 className="font-display text-base sm:text-lg font-bold text-slate-100">
            System Health — Persistência Dupla SQLite & Firestore
          </h2>
          <p className="text-xs text-slate-400">
            Monitoramento em tempo real da conectividade SQLite local (sem exposição de caminhos em disco) e da sincronização com a instância Firestore.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3 shrink-0">
          <span className="text-xs font-mono-tabular text-slate-400">
            Última coleta: {formatIsoTime(sqliteSummary.checkedAt ?? firestoreSummary.checkedAt)}
          </span>
          <button
            type="button"
            disabled={refreshing}
            onClick={() => void runDiagnostics()}
            className="min-h-[40px] px-4 py-2 text-xs font-semibold bg-sky-500 text-slate-950 hover:bg-sky-400 disabled:opacity-60 rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            {refreshing ? 'Verificando...' : 'Atualizar Diagnóstico'}
          </button>
        </div>
      </div>

      {/* Top 3-Column Overview Metrics Strip */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="bg-[#111620] border border-white/10 rounded-xl p-4 space-y-1.5">
          <div className="text-xs text-slate-400">Estado Geral da Persistência</div>
          <StatusIndicator tone={dualTone} label={dualSummary.label} />
          <p className="text-xs text-slate-400 leading-relaxed">{dualSummary.detail}</p>
        </div>

        <div className="bg-[#111620] border border-white/10 rounded-xl p-4 space-y-1.5">
          <div className="flex items-center justify-between gap-2 text-xs text-slate-400">
            <span>SQLite Local</span>
            <span className="font-mono-tabular text-slate-300">
              {sqliteSummary.latencyMs !== null ? `${sqliteSummary.latencyMs} ms` : 'NÃO MEDIDO'}
            </span>
          </div>
          <StatusIndicator tone={sqliteTone} label={sqliteSummary.label} />
          <div className="text-xs font-mono-tabular text-slate-400">
            {sqliteSummary.totalRecords} registros · {sqliteSummary.totalSizeLabel}
          </div>
        </div>

        <div className="bg-[#111620] border border-white/10 rounded-xl p-4 space-y-1.5">
          <div className="flex items-center justify-between gap-2 text-xs text-slate-400">
            <span>Instância Firestore</span>
            <span className="font-mono-tabular text-slate-300">
              {firestoreSummary.latencyMs !== null
                ? `${firestoreSummary.latencyMs} ms`
                : 'NÃO MEDIDO'}
            </span>
          </div>
          <StatusIndicator tone={firestoreTone} label={firestoreSummary.label} />
          <div className="text-xs font-mono-tabular text-slate-400">
            {firestoreSummary.syncedProjectsCount} projetos ·{' '}
            {firestoreSummary.syncedDeliverablesCount} entregáveis
          </div>
        </div>
      </div>

      {/* Main Side-by-Side Diagnostics Panels */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Left: Local SQLite Database Connectivity (Strictly NO local DB file paths) */}
        <div className="bg-[#111620] border border-white/10 rounded-xl p-4 sm:p-5 space-y-4">
          <div className="flex items-center justify-between gap-2 pb-3 border-b border-white/10">
            <div className="flex items-center gap-2 min-w-0">
              <Database className="w-4 h-4 text-sky-400 shrink-0" />
              <h3 className="font-display text-sm font-semibold text-slate-100 truncate">
                Conectividade SQLite Local
              </h3>
            </div>
            <StatusIndicator tone={sqliteTone} label={sqliteSummary.label} />
          </div>

          {sqliteLoading && !sqlitePayload ? (
            <div className="space-y-2.5" aria-busy="true">
              <div className="h-11 rounded-lg bg-white/5" />
              <div className="h-11 rounded-lg bg-white/5" />
              <div className="h-24 rounded-lg bg-white/5" />
            </div>
          ) : sqliteError ? (
            <div className="p-3 bg-rose-500/10 border border-rose-400/30 rounded-lg space-y-2">
              <div className="text-xs font-medium text-rose-300">{sqliteSummary.detail}</div>
              <button
                type="button"
                onClick={() => void runDiagnostics()}
                className="min-h-[36px] px-3 py-1.5 text-xs font-semibold bg-[#0c1017] border border-white/15 text-slate-100 rounded-lg cursor-pointer"
              >
                Tentar Reconectar
              </button>
            </div>
          ) : (
            <div className="space-y-4">
              {/* Logical Engines Table (Strictly logical storeId, never filesystem paths) */}
              <div className="divide-y divide-white/8 border border-white/8 rounded-lg bg-[#0c1017]">
                {sqliteSummary.engines.map((engine) => (
                  <div
                    key={engine.storeId}
                    className="px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="font-medium text-slate-100 truncate">{engine.label}</div>
                      <div className="text-[11px] font-mono-tabular text-slate-400 truncate">
                        {engine.storeId} · Integridade: {engine.integrityLabel}
                      </div>
                    </div>
                    <div className="sm:text-right font-mono-tabular shrink-0">
                      <div className={engine.connected ? 'text-emerald-400' : 'text-rose-400'}>
                        {engine.connected ? 'ONLINE' : 'OFFLINE'} · {engine.sizeLabel}
                      </div>
                      <div className="text-[11px] text-slate-400">
                        {engine.primaryMetricLabel}: {engine.primaryMetricValue}
                      </div>
                    </div>
                  </div>
                ))}
              </div>

              {/* Runtime & Security Policy Row */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
                <div className="px-3 py-2 bg-[#0c1017] border border-white/8 rounded-lg">
                  <div className="text-slate-400">Política .gitignore</div>
                  <div
                    className={`font-medium flex items-center gap-1 mt-0.5 ${
                      sqliteSummary.gitignoreCompliant ? 'text-emerald-400' : 'text-amber-400'
                    }`}
                  >
                    <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                    <span>
                      {sqliteSummary.gitignoreCompliant ? 'Bloqueio ativo' : 'Revisão pendente'}
                    </span>
                  </div>
                </div>
                <div className="px-3 py-2 bg-[#0c1017] border border-white/8 rounded-lg">
                  <div className="text-slate-400">Runtime Node.js</div>
                  <div className="font-mono-tabular text-slate-100 mt-0.5">
                    {sqliteSummary.nodeVersion}
                  </div>
                </div>
                <div className="px-3 py-2 bg-[#0c1017] border border-white/8 rounded-lg">
                  <div className="text-slate-400">Clientes WebSocket</div>
                  <div className="font-mono-tabular text-slate-100 mt-0.5">
                    {sqliteSummary.wsClients} conectados
                  </div>
                </div>
              </div>

              {/* Recent Metadata Audit Trail */}
              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-slate-200">Trilha de Auditoria Transacional</span>
                  <span className="font-mono-tabular text-slate-400">
                    {sqliteSummary.auditRows.length} eventos recentes
                  </span>
                </div>
                {sqliteSummary.auditRows.length === 0 ? (
                  <div className="p-3 bg-[#0c1017] border border-white/8 rounded-lg text-xs text-slate-400">
                    Nenhum evento de metadado registrado nesta sessão ainda.
                  </div>
                ) : (
                  <div className="overflow-x-auto border border-white/8 rounded-lg bg-[#0c1017]">
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-white/8 text-slate-400">
                        <tr>
                          <th className="py-2 px-3 font-medium">Namespace / Chave</th>
                          <th className="py-2 px-3 font-medium">Ação</th>
                          <th className="py-2 px-3 font-medium text-right">SHA-256</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-white/6">
                        {sqliteSummary.auditRows.slice(0, 5).map((row) => (
                          <tr key={row.id} className="hover:bg-white/[0.02]">
                            <td className="py-2 px-3 font-mono-tabular text-slate-200">
                              {row.namespace}.{row.key}
                            </td>
                            <td className="py-2 px-3 font-mono-tabular text-sky-300">
                              {row.action}
                            </td>
                            <td className="py-2 px-3 font-mono-tabular text-slate-400 text-right">
                              {row.sha256.slice(0, 12)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Right: Firestore Synchronization Health */}
        <div className="bg-[#111620] border border-white/10 rounded-xl p-4 sm:p-5 space-y-4">
          <div className="flex items-center justify-between gap-2 pb-3 border-b border-white/10">
            <div className="flex items-center gap-2 min-w-0">
              <Cloud className="w-4 h-4 text-sky-400 shrink-0" />
              <h3 className="font-display text-sm font-semibold text-slate-100 truncate">
                Sincronização Cloud Firestore
              </h3>
            </div>
            <StatusIndicator tone={firestoreTone} label={firestoreSummary.label} />
          </div>

          <p className="text-xs text-slate-300 leading-relaxed">{firestoreSummary.detail}</p>

          <div className="divide-y divide-white/8 border border-white/8 rounded-lg bg-[#0c1017] text-xs">
            <div className="px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <span className="text-slate-400 shrink-0 whitespace-nowrap">Projeto Firebase</span>
              <span className="font-mono-tabular text-slate-100 truncate">
                {firestoreSummary.projectId}
              </span>
            </div>
            <div className="px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <span className="text-slate-400 shrink-0 whitespace-nowrap">Database Nomeado</span>
              <span
                title={firestoreSummary.databaseId}
                className="font-mono-tabular text-slate-200 truncate sm:text-right min-w-0"
              >
                {firestoreSummary.databaseId}
              </span>
            </div>
            <div className="px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-1">
              <span className="text-slate-400">Estado de Autenticação</span>
              <span className="text-slate-100">{firestoreSummary.authLabel}</span>
            </div>
            <div className="px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-1">
              <span className="text-slate-400">Conectividade do Navegador</span>
              <span
                className={`font-mono-tabular ${
                  firestoreSummary.navigatorOnline ? 'text-emerald-400' : 'text-rose-400'
                }`}
              >
                {firestoreSummary.navigatorOnline ? 'ONLINE' : 'OFFLINE'}
              </span>
            </div>
            <div className="px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-1">
              <span className="text-slate-400">Latência da Sonda (getDocFromServer)</span>
              <span className="font-mono-tabular text-slate-100">
                {firestoreSummary.latencyMs !== null
                  ? `${firestoreSummary.latencyMs} ms`
                  : 'NÃO MEDIDO'}
              </span>
            </div>
            <div className="px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-1">
              <span className="text-slate-400">Última Sincronização de Coleções</span>
              <span className="font-mono-tabular text-slate-100">
                {formatIsoTime(firestoreSummary.lastSyncAt)}
              </span>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 text-xs">
            <div className="px-3.5 py-2.5 bg-[#0c1017] border border-white/8 rounded-lg">
              <div className="text-slate-400">Projetos Sincronizados</div>
              <div className="font-mono-tabular text-base font-semibold text-slate-100 mt-0.5">
                {firestoreSummary.syncedProjectsCount}
              </div>
            </div>
            <div className="px-3.5 py-2.5 bg-[#0c1017] border border-white/8 rounded-lg">
              <div className="text-slate-400">Entregáveis na Nuvem</div>
              <div className="font-mono-tabular text-base font-semibold text-slate-100 mt-0.5">
                {firestoreSummary.syncedDeliverablesCount}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
            {!firestoreSummary.isAuthenticatedVerified && (
              <button
                type="button"
                disabled={authBusy}
                onClick={() => void onSignInGoogle()}
                className="min-h-[40px] px-3.5 py-2 text-xs font-semibold bg-emerald-500 text-slate-950 hover:bg-emerald-400 disabled:opacity-60 rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
              >
                <LogIn className="w-3.5 h-3.5" />
                {authBusy ? 'Conectando...' : 'Conectar Conta Google'}
              </button>
            )}
            <button
              type="button"
              disabled={firestoreProbing}
              onClick={() => void runDiagnostics()}
              className="min-h-[40px] px-3.5 py-2 text-xs font-medium bg-[#0c1017] border border-white/15 text-slate-100 hover:border-sky-400/50 disabled:opacity-60 rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${firestoreProbing ? 'animate-spin' : ''}`} />
              Executar Sonda Firestore
            </button>
          </div>
        </div>
      </div>
    </section>
  );
};
