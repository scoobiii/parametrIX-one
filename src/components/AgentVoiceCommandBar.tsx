import React, { useState } from 'react';
import { Cloud, Code2, Cpu, Sparkles } from 'lucide-react';
import { AgentHarnessDock, type AgentHarnessDockProps } from './AgentHarnessDock';
import type { EngineeringArea } from '../types/cad';
import type { HarnessLayer } from '../kernel/qwenSimpleToolHarness';

interface AgentVoiceCommandBarProps {
  offlineMode?: boolean;
  googleUserEmail?: string | null;
  googleAccessToken?: string | null;
  onConnectGoogleDrive?: () => Promise<string | null | void>;
  activeArea: EngineeringArea;
  harnessLayer?: HarnessLayer;
  activeAxisLabel?: string;
  activeProjectTitle?: string;
  lastVoiceStatus: string | null;
  harnessDockProps?: Omit<AgentHarnessDockProps, 'layer' | 'title'>;
}

export const AgentVoiceCommandBar: React.FC<AgentVoiceCommandBarProps> = ({
  offlineMode = false,
  googleUserEmail = null,
  googleAccessToken = null,
  onConnectGoogleDrive,
  activeArea,
  harnessLayer,
  activeAxisLabel,
  activeProjectTitle,
  lastVoiceStatus,
  harnessDockProps,
}) => {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerSubView, setDrawerSubView] = useState<'chat' | 'qwen-inspector'>('chat');

  const openPanel = (mode: 'chat' | 'qwen-inspector') => {
    if (drawerOpen && drawerSubView === mode) {
      setDrawerOpen(false);
      return;
    }
    setDrawerSubView(mode);
    setDrawerOpen(true);
  };

  return (
    <div className="border-b border-white/10 bg-[#0d121a] px-3 sm:px-5 py-1.5 shrink-0 relative z-20">
      <div className="flex flex-wrap items-center justify-between gap-2">
        {/* Left: Active Axis & Project Context (Clean single-line summary) */}
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="inline-flex items-center gap-1.5 text-[11px] font-mono-tabular text-sky-300 font-semibold whitespace-nowrap">
            <Cpu className="w-3.5 h-3.5 shrink-0 text-emerald-400" />
            {activeAxisLabel || activeArea.toUpperCase()}
          </span>

          {activeProjectTitle && (
            <span className="text-[11px] text-slate-300 truncate max-w-[200px] sm:max-w-[320px]">
              · {activeProjectTitle}
            </span>
          )}

          {lastVoiceStatus && (
            <span className="hidden lg:inline text-[11px] font-mono-tabular text-slate-400 truncate max-w-[340px]">
              · {lastVoiceStatus}
            </span>
          )}

          {googleUserEmail && (
            <div className="hidden md:flex items-center gap-1.5 text-[11px] font-mono-tabular text-slate-300 border-l border-white/10 pl-2.5">
              <Cloud className="w-3.5 h-3.5 text-sky-400 shrink-0" />
              {googleAccessToken ? (
                <span className="text-emerald-300">Drive OK</span>
              ) : (
                onConnectGoogleDrive && (
                  <button
                    type="button"
                    onClick={() => void onConnectGoogleDrive()}
                    className="text-sky-300 hover:text-sky-200 underline cursor-pointer whitespace-nowrap"
                  >
                    Ativar Drive
                  </button>
                )
              )}
            </div>
          )}
        </div>

        {/* Right: Single Unified Launcher for Chat ParametrIX Harness + Qwen Inspector */}
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => openPanel('chat')}
            className={`flex items-center gap-1.5 px-2.5 py-1 border rounded text-[11px] font-semibold cursor-pointer transition-colors whitespace-nowrap shrink-0 ${
              drawerOpen && drawerSubView === 'chat'
                ? 'border-sky-400 bg-sky-500/20 text-sky-100'
                : 'border-emerald-400/45 bg-emerald-500/12 hover:bg-emerald-500/22 text-emerald-200'
            }`}
            title="Abrir Chat ParametrIX Harness (comandos naturais/JSON, voz, ferramentas do eixo e projetos)"
          >
            <Sparkles className="w-3.5 h-3.5 shrink-0 text-emerald-300" />
            <span>{offlineMode ? 'Offline: ' : ''}Chat ParametrIX Harness</span>
          </button>

          <button
            type="button"
            onClick={() => openPanel('qwen-inspector')}
            className={`flex items-center gap-1.5 px-2.5 py-1 border rounded text-[11px] font-mono-tabular cursor-pointer transition-colors whitespace-nowrap shrink-0 ${
              drawerOpen && drawerSubView === 'qwen-inspector'
                ? 'border-amber-400 bg-amber-500/20 text-amber-100'
                : 'border-white/15 bg-[#141a24] hover:border-amber-400/50 text-slate-200'
            }`}
            title="Inspecionar pacote JSON/STv1 Wire enviado ao Qwen, RAG e Olho MCP"
          >
            <Code2 className="w-3.5 h-3.5 shrink-0 text-amber-400" />
            <span>Qwen Inspector</span>
          </button>
        </div>
      </div>

      {drawerOpen && harnessDockProps && (
        <div className="mt-2">
          <AgentHarnessDock
            layer={harnessLayer ?? activeArea}
            title={`${activeAxisLabel || activeArea.toUpperCase()} · Chat ParametrIX Harness`}
            defaultExpanded
            initialSubView={drawerSubView}
            {...harnessDockProps}
          />
        </div>
      )}
    </div>
  );
};
