import { useState, type FormEvent } from 'react';
import { LogOut, ShieldCheck } from 'lucide-react';
import type { AuthProviderName, UserProfile } from '../types/sprint0';

interface LoginGadPanelProps {
  user: UserProfile | null;
  onAuthenticated: (token: string, user: UserProfile) => void;
  onLogout: () => void;
}

const PROVIDERS: AuthProviderName[] = ['Google', 'Microsoft', 'Oracle', 'Zoho', 'Apple', 'Email'];

export function LoginGadPanel({ user, onAuthenticated, onLogout }: LoginGadPanelProps) {
  const [provider, setProvider] = useState<AuthProviderName>('Google');
  const [email, setEmail] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [gadConsent20Pct, setGadConsent20Pct] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setErrorMessage(null);
    setSubmitting(true);

    try {
      const response = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email,
          password,
          provider,
          displayName: displayName || undefined,
          gadConsent20Pct,
        }),
      });

      const data = (await response.json()) as {
        token?: string;
        user?: UserProfile;
        error?: string;
      };

      if (!response.ok || !data.token || !data.user) {
        setErrorMessage(data.error ?? 'Falha ao autenticar.');
        return;
      }

      onAuthenticated(data.token, data.user);
      setPassword('');
    } catch {
      setErrorMessage('Erro de conexão com o servidor local.');
    } finally {
      setSubmitting(false);
    }
  }

  if (user) {
    return (
      <section
        aria-labelledby="auth-session-heading"
        className="rounded-xl border border-slate-200 bg-white p-6"
      >
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 id="auth-session-heading" className="text-base font-semibold text-slate-900">
              Sessão Operacional Ativa
            </h2>
            <p className="mt-1 text-sm text-slate-600">
              {user.displayName} · {user.email} · Provedor {user.provider}
            </p>
          </div>

          <button
            type="button"
            onClick={onLogout}
            className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
          >
            <LogOut className="h-4 w-4" aria-hidden="true" />
            <span>Encerrar Sessão</span>
          </button>
        </div>

        <dl className="mt-6 grid grid-cols-1 gap-4 border-t border-slate-100 pt-4 sm:grid-cols-3">
          <div>
            <dt className="text-xs font-medium text-slate-500">Identificador</dt>
            <dd className="mt-1 font-mono text-sm text-slate-900">{user.id}</dd>
          </div>
          <div>
            <dt className="text-xs font-medium text-slate-500">Compartilhamento Voluntário GAD</dt>
            <dd className="mt-1 inline-flex items-center gap-1.5 text-sm font-medium text-emerald-700">
              <ShieldCheck className="h-4 w-4" aria-hidden="true" />
              <span>{user.gadConsent20Pct ? '20% Aceito Explicitamente' : 'NÃO ACEITO'}</span>
            </dd>
          </div>
          <div>
            <dt className="text-xs font-medium text-slate-500">Data do Termo</dt>
            <dd className="mt-1 font-mono text-xs text-slate-700 tabular-nums">
              {new Date(user.gadConsentAt).toLocaleString('pt-BR')}
            </dd>
          </div>
        </dl>
      </section>
    );
  }

  return (
    <section
      aria-labelledby="auth-login-heading"
      className="rounded-xl border border-slate-200 bg-white p-6"
    >
      <h2 id="auth-login-heading" className="text-base font-semibold text-slate-900">
        Acesso Proprietário & Termo GAD (20%)
      </h2>
      <p className="mt-1 text-sm text-slate-600">
        Persistência local dupla imediata em SQLite com fila de sincronização Firestore.
      </p>

      <form onSubmit={handleSubmit} className="mt-5 space-y-4">
        <div>
          <span className="block text-xs font-medium text-slate-700">Provedor de Identidade</span>
          <div className="mt-2 grid grid-cols-3 gap-2 sm:grid-cols-6">
            {PROVIDERS.map((item) => (
              <button
                key={item}
                type="button"
                onClick={() => setProvider(item)}
                aria-pressed={provider === item}
                className={`min-h-10 rounded-lg border px-3 py-2 text-xs font-medium transition-colors ${
                  provider === item
                    ? 'border-blue-600 bg-blue-50 text-blue-800'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                {item}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="login-email" className="block text-xs font-medium text-slate-700">
              E-mail corporativo ou pessoal
            </label>
            <input
              id="login-email"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="engenheiro@empresa.com"
              className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor="login-display-name" className="block text-xs font-medium text-slate-700">
              Nome do operador (opcional)
            </label>
            <input
              id="login-display-name"
              type="text"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              placeholder="Nome completo"
              className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
            />
          </div>
        </div>

        <div>
          <label htmlFor="login-password" className="block text-xs font-medium text-slate-700">
            Senha de acesso local (mínimo 6 caracteres)
          </label>
          <input
            id="login-password"
            type="password"
            required
            minLength={6}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="••••••••"
            className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
          />
        </div>

        <div className="rounded-lg border border-slate-200 bg-slate-50 p-4">
          <label className="flex items-start gap-3 text-sm text-slate-800 cursor-pointer">
            <input
              id="gad-consent-checkbox"
              type="checkbox"
              checked={gadConsent20Pct}
              onChange={(e) => setGadConsent20Pct(e.target.checked)}
              className="mt-1 h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-600"
            />
            <span>
              <strong>Termo Explícito de Compartilhamento Voluntário de 20% do GAD:</strong>{' '}
              autorizo o registro auditável de 20% do GAD gerado nesta sessão para validação VUC
              e evolução do ecossistema Parametrix, sem uso de dados mockados.
            </span>
          </label>
        </div>

        {errorMessage && (
          <div
            role="alert"
            className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
          >
            {errorMessage}
          </div>
        )}

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={submitting}
            className="min-h-11 rounded-lg bg-blue-600 px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-blue-700 disabled:opacity-50"
          >
            {submitting ? 'Autenticando...' : `Entrar com ${provider}`}
          </button>
        </div>
      </form>
    </section>
  );
}
