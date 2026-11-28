import { useState, type FormEvent } from 'react';
import { CheckCircle2, ShieldAlert } from 'lucide-react';
import type { VucLatestResponse } from '../types/sprint0';

interface VucFormalPanelProps {
  data: VucLatestResponse | null;
  loading: boolean;
  onRefresh: () => Promise<void>;
}

export function VucFormalPanel({ data, loading, onRefresh }: VucFormalPanelProps) {
  const [operation, setOperation] = useState('sprint0-manual-check');
  const [verifyFeedback, setVerifyFeedback] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function handleVerifyCurrent() {
    if (!data?.proof) return;
    setBusy(true);
    setVerifyFeedback(null);
    try {
      const res = await fetch('/api/vuc/formal-verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ proof: data.proof }),
      });
      const result = (await res.json()) as { verification?: { valid: boolean; reason: string } };
      setVerifyFeedback(result.verification?.reason ?? 'Verificação concluída.');
    } finally {
      setBusy(false);
    }
  }

  async function handleCustomEmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setVerifyFeedback(null);
    try {
      const res = await fetch('/api/vuc/formal-verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          operation,
          input: { operation, timestamp: new Date().toISOString() },
          output: { verifiedBy: 'Parametrix-Ed25519' },
        }),
      });
      const result = (await res.json()) as {
        proof?: { vuc_id: string };
        verification?: { reason: string };
      };
      setVerifyFeedback(
        result.proof
          ? `Prova ${result.proof.vuc_id} gravada: ${result.verification?.reason ?? 'OK'}`
          : 'Erro ao emitir prova.',
      );
      await onRefresh();
    } finally {
      setBusy(false);
    }
  }

  return (
    <section
      aria-labelledby="vuc-panel-heading"
      className="rounded-xl border border-slate-200 bg-white p-6"
    >
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 id="vuc-panel-heading" className="text-base font-semibold text-slate-900">
            Prova Formal VUC (Ed25519)
          </h2>
          <p className="mt-1 text-sm text-slate-600">
            Registro criptográfico determinístico em <code className="font-mono text-xs">proof/vuc-latest.json</code>.
          </p>
        </div>

        {data?.proof && (
          <button
            type="button"
            onClick={handleVerifyCurrent}
            disabled={busy}
            className="min-h-10 rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50"
          >
            Verificar Assinatura Atual
          </button>
        )}
      </div>

      {loading && <p className="mt-4 text-sm text-slate-500">Carregando prova VUC...</p>}

      {!loading && !data?.proof && (
        <p className="mt-4 text-sm text-slate-600">
          Nenhuma prova VUC emitida ainda. Utilize &ldquo;Emitir Prova VUC&rdquo; acima.
        </p>
      )}

      {data?.proof && (
        <div className="mt-5 space-y-5">
          <div className="flex flex-wrap items-center gap-3 border-y border-slate-100 py-3 text-sm">
            {data.verification.valid ? (
              <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-700">
                <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                <span>{data.proof.status}</span>
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 font-semibold text-red-700">
                <ShieldAlert className="h-4 w-4" aria-hidden="true" />
                <span>INVÁLIDA</span>
              </span>
            )}
            <span className="text-slate-400" aria-hidden="true">·</span>
            <span className="font-mono text-slate-900 tabular-nums">{data.proof.vuc_id}</span>
            <span className="text-slate-400" aria-hidden="true">·</span>
            <span className="text-slate-600">Operação: {data.proof.operation}</span>
            <span className="text-slate-400" aria-hidden="true">·</span>
            <span className="font-mono text-slate-600 tabular-nums">{data.proof.duracao_ms} ms</span>
          </div>

          <dl className="grid grid-cols-1 gap-4 text-xs sm:grid-cols-2">
            <div>
              <dt className="font-medium text-slate-500">hash_input (SHA-256)</dt>
              <dd className="mt-1 break-all font-mono text-slate-900">{data.proof.hash_input}</dd>
            </div>
            <div>
              <dt className="font-medium text-slate-500">hash_output (SHA-256)</dt>
              <dd className="mt-1 break-all font-mono text-slate-900">{data.proof.hash_output}</dd>
            </div>
            <div>
              <dt className="font-medium text-slate-500">hash_processo (SHA-256)</dt>
              <dd className="mt-1 break-all font-mono text-slate-900">{data.proof.hash_processo}</dd>
            </div>
            <div>
              <dt className="font-medium text-slate-500">Assinatura Ed25519 (Base64)</dt>
              <dd className="mt-1 break-all font-mono text-slate-900">{data.proof.signature}</dd>
            </div>
          </dl>

          {verifyFeedback && (
            <div className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-2.5 text-sm text-slate-800">
              {verifyFeedback}
            </div>
          )}

          <form onSubmit={handleCustomEmit} className="flex flex-wrap items-end gap-3 border-t border-slate-100 pt-4">
            <div className="min-w-56 flex-1">
              <label htmlFor="vuc-operation-input" className="block text-xs font-medium text-slate-700">
                Registrar nova operação formal VUC
              </label>
              <input
                id="vuc-operation-input"
                type="text"
                required
                value={operation}
                onChange={(e) => setOperation(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
              />
            </div>
            <button
              type="submit"
              disabled={busy}
              className="min-h-10 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
            >
              Assinar & Gravar Prova
            </button>
          </form>

          {data.history.length > 0 && (
            <div className="overflow-x-auto border-t border-slate-100 pt-4">
              <h3 className="text-xs font-semibold text-slate-700">Histórico Recente (SQLite)</h3>
              <table className="mt-2 w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="py-2 pr-4 font-medium">vuc_id</th>
                    <th className="py-2 pr-4 font-medium">Operação</th>
                    <th className="py-2 pr-4 font-medium">Status</th>
                    <th className="py-2 text-right font-medium">Duração</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.history.map((item) => (
                    <tr key={item.vuc_id} className="hover:bg-slate-50">
                      <td className="py-2 pr-4 font-mono text-slate-900">{item.vuc_id}</td>
                      <td className="py-2 pr-4 text-slate-700">{item.operation}</td>
                      <td className="py-2 pr-4 font-medium text-emerald-700">{item.status}</td>
                      <td className="py-2 text-right font-mono tabular-nums text-slate-600">
                        {item.duracao_ms} ms
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
