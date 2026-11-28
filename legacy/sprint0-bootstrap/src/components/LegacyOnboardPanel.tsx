import { Archive } from 'lucide-react';
import type { LegacyAudit } from '../types/sprint0';

interface LegacyOnboardPanelProps {
  legacy: LegacyAudit | null;
  loading: boolean;
}

export function LegacyOnboardPanel({ legacy, loading }: LegacyOnboardPanelProps) {
  return (
    <section
      aria-labelledby="legacy-heading"
      className="rounded-xl border border-slate-200 bg-white p-6"
    >
      <div className="flex items-center gap-2.5">
        <Archive className="h-5 w-5 text-slate-700" aria-hidden="true" />
        <h2 id="legacy-heading" className="text-base font-semibold text-slate-900">
          Preservação de Legados & Onboard
        </h2>
      </div>
      <p className="mt-1 text-sm text-slate-600">
        Arquivos movidos para <code className="font-mono text-xs">legacy/</code> com verificação SHA-256 em{' '}
        <code className="font-mono text-xs">proof/vuc-legacy-*.txt</code>.
      </p>

      {loading && <p className="mt-4 text-sm text-slate-500">Inspecionando diretório legacy/...</p>}

      {legacy && (
        <div className="mt-5 space-y-4">
          <div className="text-xs text-slate-600">
            Manifestos encontrados:{' '}
            <span className="font-mono text-slate-900">
              {legacy.manifestFiles.length > 0 ? legacy.manifestFiles.join(', ') : 'NÃO CADASTRADO'}
            </span>
          </div>

          {legacy.files.length === 0 ? (
            <p className="rounded-lg border border-slate-200 bg-slate-50 p-4 text-sm text-slate-600">
              Nenhum artefato legado arquivado até o momento.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="py-2 pr-4 font-medium">Arquivo</th>
                    <th className="py-2 pr-4 font-medium">SHA-256</th>
                    <th className="py-2 text-right font-medium">Tamanho</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {legacy.files.map((file) => (
                    <tr key={file.relativePath}>
                      <td className="py-2 pr-4 font-mono text-slate-900">{file.relativePath}</td>
                      <td className="py-2 pr-4 font-mono text-slate-700">{file.sha256}</td>
                      <td className="py-2 text-right font-mono tabular-nums text-slate-600">
                        {file.sizeBytes} B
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
