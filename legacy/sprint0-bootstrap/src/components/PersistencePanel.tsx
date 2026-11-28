import { Database, AlertTriangle, CheckCircle2 } from 'lucide-react';
import type { PersistenceStatus } from '../types/sprint0';

interface PersistencePanelProps {
  status: PersistenceStatus | null;
  loading: boolean;
}

export function PersistencePanel({ status, loading }: PersistencePanelProps) {
  return (
    <section
      aria-labelledby="persistence-heading"
      className="rounded-xl border border-slate-200 bg-white p-6"
    >
      <div className="flex items-center gap-2.5">
        <Database className="h-5 w-5 text-slate-700" aria-hidden="true" />
        <h2 id="persistence-heading" className="text-base font-semibold text-slate-900">
          Persistência Dupla (SQLite + Firestore Nomeado)
        </h2>
      </div>

      {loading && <p className="mt-4 text-sm text-slate-500">Lendo estado real dos armazenamentos...</p>}

      {status && (
        <div className="mt-5 grid grid-cols-1 gap-6 border-t border-slate-100 pt-5 lg:grid-cols-2 lg:gap-8">
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-slate-900">SQLite Local Espelhado</h3>
              <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700">
                <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                <span>{status.sqlite.mirrorParityOk ? 'PARIDADE OK' : 'DIVERGÊNCIA'}</span>
              </span>
            </div>

            <dl className="space-y-2 text-xs">
              <div className="flex justify-between gap-4">
                <dt className="text-slate-500">Banco Primário</dt>
                <dd className="font-mono text-slate-900">
                  {status.sqlite.primaryPath} ({status.sqlite.primaryExists ? 'Ativo' : 'Ausente'})
                </dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-slate-500">Espelho SQLite</dt>
                <dd className="font-mono text-slate-900">
                  {status.sqlite.mirrorPath} ({status.sqlite.mirrorExists ? 'Ativo' : 'Ausente'})
                </dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-slate-500">Usuários cadastrados</dt>
                <dd className="font-mono font-semibold text-slate-900 tabular-nums">
                  {status.sqlite.usersCount}
                </dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-slate-500">Provas VUC persistidas</dt>
                <dd className="font-mono font-semibold text-slate-900 tabular-nums">
                  {status.sqlite.vucProofsCount}
                </dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-slate-500">Fila de sincronização (Outbox)</dt>
                <dd className="font-mono font-semibold text-slate-900 tabular-nums">
                  {status.sqlite.pendingOutboxCount}
                </dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-slate-500">Metadados transacionais</dt>
                <dd className="font-mono font-semibold text-slate-900 tabular-nums">
                  {status.sqlite.metadataCount}
                </dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-slate-500">Integridade SQLite (PRAGMA)</dt>
                <dd className="font-mono font-semibold text-emerald-700">
                  {status.sqlite.integrityCheck.toUpperCase()}
                </dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-slate-500">Não versionamento (.db / .sqlite)</dt>
                <dd
                  className={`font-mono font-semibold ${
                    status.gitignoreLock.compliant ? 'text-emerald-700' : 'text-red-700'
                  }`}
                >
                  {status.gitignoreLock.compliant ? 'BLOQUEADO NO .GITIGNORE' : 'NÃO BLOQUEADO'}
                </dd>
              </div>
            </dl>
          </div>

          <div className="space-y-4 border-t border-slate-100 pt-5 lg:border-t-0 lg:border-l lg:pl-8 lg:pt-0">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-slate-900">Firebase Firestore Nomeado</h3>
              <span
                className={`inline-flex items-center gap-1 text-xs font-semibold ${
                  status.firestore.configured ? 'text-emerald-700' : 'text-amber-700'
                }`}
              >
                {status.firestore.configured ? (
                  <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <AlertTriangle className="h-4 w-4" aria-hidden="true" />
                )}
                <span>{status.firestore.status}</span>
              </span>
            </div>

            <dl className="space-y-2 text-xs">
              <div className="flex justify-between gap-4">
                <dt className="text-slate-500">Projeto Alvo</dt>
                <dd className="font-mono text-slate-900">{status.firestore.projectId}</dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-slate-500">Região</dt>
                <dd className="font-mono text-slate-900">{status.firestore.region}</dd>
              </div>
              <div>
                <dt className="text-slate-500">Database ID</dt>
                <dd className="mt-0.5 break-all font-mono text-slate-900">
                  {status.firestore.databaseId}
                </dd>
              </div>
            </dl>

            <p className="text-xs leading-relaxed text-slate-600">{status.firestore.note}</p>
          </div>
        </div>
      )}
    </section>
  );
}
