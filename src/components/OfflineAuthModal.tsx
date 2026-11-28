import React, { useState } from 'react';
import { KeyRound, Loader2, ShieldCheck, X } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { ECOSYSTEM_ROLE_DEFINITIONS } from '../kernel/ecosystemErpLogistics';
import type { AuthUserProfile, EcosystemRole } from '../types/cad';

interface OfflineAuthModalProps {
  open: boolean;
  onClose: () => void;
  onGoogleAuthenticated?: (payload: {
    uid: string;
    email: string;
    displayName: string;
    role: EcosystemRole;
  }) => Promise<void> | void;
  onLocalAuthenticated?: (profile: AuthUserProfile) => Promise<void> | void;
}

export const OfflineAuthModal: React.FC<OfflineAuthModalProps> = ({
  open,
  onClose,
  onGoogleAuthenticated,
  onLocalAuthenticated,
}) => {
  const { signInWithGoogle, signInLocalOpenSource, authBusy, authError, clearAuthError } =
    useAuth();

  const [role, setRole] = useState<EcosystemRole>('client');
  const [email, setEmail] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [localError, setLocalError] = useState<string | null>(null);

  if (!open) return null;

  const displayedError = localError || authError;

  const handleOpenSourceSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    clearAuthError();

    const trimmedEmail = email.trim();
    if (!trimmedEmail || !trimmedEmail.includes('@')) {
      setLocalError('Informe um e-mail válido para criar ou entrar na sessão open-source.');
      return;
    }

    try {
      const profile = await signInLocalOpenSource({
        email: trimmedEmail,
        displayName: displayName.trim() || undefined,
        password: password || undefined,
        role,
      });
      await onLocalAuthenticated?.(profile);
      onClose();
    } catch (err) {
      setLocalError(
        err instanceof Error
          ? err.message
          : 'Não foi possível concluir a autenticação open-source.'
      );
    }
  };

  const handleGoogleSignIn = async () => {
    setLocalError(null);
    clearAuthError();
    try {
      const fbUser = await signInWithGoogle(role);
      if (fbUser?.uid && fbUser.email) {
        await onGoogleAuthenticated?.({
          uid: fbUser.uid,
          email: fbUser.email,
          displayName: fbUser.displayName || fbUser.email.split('@')[0] || 'Engenheiro',
          role,
        });
      }
      onClose();
    } catch (err) {
      setLocalError(
        err instanceof Error ? err.message : 'Não foi possível concluir o login com Google.'
      );
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 backdrop-blur-sm p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="auth-modal-heading"
    >
      <div className="w-full max-w-[460px] bg-white text-slate-900 border border-slate-200 rounded-2xl shadow-2xl overflow-hidden max-h-[92vh] overflow-y-auto">
        <div className="px-6 pt-5 pb-4 flex items-start justify-between gap-4 border-b border-slate-100">
          <div className="flex items-center gap-2.5">
            <svg viewBox="0 0 32 32" className="w-7 h-7 shrink-0" aria-hidden="true">
              <rect width="32" height="32" rx="7" fill="#0f172a" />
              <path
                d="M10 8h8.5c3.2 0 5.5 2.1 5.5 5.1s-2.3 5.1-5.5 5.1H14v5.8h-4V8Zm4 3.4v3.4h4.1c1.2 0 2-.7 2-1.7s-.8-1.7-2-1.7H14Z"
                fill="#0091ff"
              />
            </svg>
            <div>
              <span className="font-display text-sm font-bold tracking-tight text-slate-900">
                ParametrIX
              </span>
              <span className="block text-[11px] text-slate-500">
                Auth Open-Source Free (SQLite + scrypt + HMAC-SHA256)
              </span>
            </div>
          </div>

          <button
            type="button"
            aria-label="Fechar janela de login"
            onClick={() => {
              setLocalError(null);
              clearAuthError();
              onClose();
            }}
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100 cursor-pointer transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-6 py-5 space-y-4">
          <div>
            <h3
              id="auth-modal-heading"
              className="font-display text-[21px] font-bold text-slate-950 tracking-tight leading-snug"
            >
              Entrar sem depender do Firebase
            </h3>
            <p className="text-xs text-slate-600 mt-1 leading-relaxed">
              Autenticação nativa 100% gratuita e open-source em <strong>Node SQLite + scrypt</strong>{' '}
              (sem bloqueio de iframe ou domínio). Libera Chat Público WebRTC, ERP, CRM &amp; BI e
              MCP local imediatamente.
            </p>
          </div>

          <form onSubmit={(e) => void handleOpenSourceSubmit(e)} className="space-y-3" noValidate>
            <div className="space-y-1">
              <label
                htmlFor="ecosystem-role-select"
                className="block text-xs font-medium text-slate-700"
              >
                Perfil operacional no ecossistema
              </label>
              <select
                id="ecosystem-role-select"
                aria-label="Perfil de atuação"
                value={role}
                onChange={(e) => setRole(e.target.value as EcosystemRole)}
                className="w-full h-10 px-3 text-sm bg-slate-50 border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:border-[#0091ff] focus:bg-white transition-colors"
              >
                {Object.values(ECOSYSTEM_ROLE_DEFINITIONS).map((r) => (
                  <option key={r.role} value={r.role}>
                    {r.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div className="space-y-1">
                <label htmlFor="local-auth-email" className="block text-xs font-medium text-slate-700">
                  E-mail profissional
                </label>
                <input
                  id="local-auth-email"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="engenheiro@empresa.com"
                  className="w-full h-10 px-3 text-sm bg-slate-50 border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:border-[#0091ff] focus:bg-white"
                />
              </div>
              <div className="space-y-1">
                <label htmlFor="local-auth-name" className="block text-xs font-medium text-slate-700">
                  Nome de exibição
                </label>
                <input
                  id="local-auth-name"
                  type="text"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder="Eng. Aero AS9100"
                  className="w-full h-10 px-3 text-sm bg-slate-50 border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:border-[#0091ff] focus:bg-white"
                />
              </div>
            </div>

            <div className="space-y-1">
              <label htmlFor="local-auth-password" className="block text-xs font-medium text-slate-700">
                Senha local (opcional em novo cadastro; validada via scrypt)
              </label>
              <input
                id="local-auth-password"
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                className="w-full h-10 px-3 text-sm bg-slate-50 border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:border-[#0091ff] focus:bg-white"
              />
            </div>

            {displayedError && (
              <div
                role="alert"
                className="p-3 bg-rose-50 border border-rose-200 rounded-lg text-xs text-rose-800 leading-relaxed"
              >
                {displayedError}
              </div>
            )}

            <button
              type="submit"
              disabled={authBusy}
              className="w-full min-h-[44px] px-4 py-2.5 text-sm font-semibold bg-[#0f172a] hover:bg-slate-800 text-white rounded-xl transition-all flex items-center justify-center gap-2 disabled:opacity-60 cursor-pointer shadow-sm"
            >
              {authBusy ? (
                <Loader2 className="w-4 h-4 animate-spin text-sky-400" />
              ) : (
                <KeyRound className="w-4 h-4 text-sky-400" />
              )}
              <span>Entrar Grátis (Auth Open-Source SQLite)</span>
            </button>
          </form>

          <div className="relative flex items-center py-0.5">
            <div className="flex-grow border-t border-slate-200" />
            <span className="shrink mx-3 text-[11px] text-slate-400">
              ou nuvem (pode exigir domínio autorizado)
            </span>
            <div className="flex-grow border-t border-slate-200" />
          </div>

          <button
            type="button"
            disabled={authBusy}
            onClick={() => void handleGoogleSignIn()}
            className="w-full min-h-[42px] px-4 py-2 text-xs font-semibold bg-white hover:bg-slate-50 text-slate-800 border border-slate-300 hover:border-[#0091ff] rounded-xl transition-all flex items-center justify-center gap-2.5 disabled:opacity-60 cursor-pointer"
          >
            <svg viewBox="0 0 24 24" className="w-4 h-4 shrink-0" aria-hidden="true">
              <path
                fill="#4285F4"
                d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
              />
              <path
                fill="#34A853"
                d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
              />
              <path
                fill="#FBBC05"
                d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
              />
              <path
                fill="#EA4335"
                d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
              />
            </svg>
            <span>Continuar com Google (Firebase Auth opcional)</span>
          </button>

          <div className="pt-2 border-t border-slate-100 flex items-start gap-2 text-[11px] text-slate-500">
            <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
            <span>
              Sessão via cookie HttpOnly HMAC-SHA256 + SQLite local. Alternativas open-source self-hosted compatíveis via OIDC: <strong>Keycloak</strong>, <strong>Authentik</strong>, <strong>Better Auth</strong> e <strong>Supabase GoTrue</strong>.
            </span>
          </div>
        </div>
      </div>
    </div>
  );
};
