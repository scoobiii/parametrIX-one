import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  Bot,
  ChevronDown,
  ChevronUp,
  Cloud,
  Code2,
  Cpu,
  Eye,
  FolderGit2,
  GitBranch,
  KeyRound,
  Layers,
  MessageSquare,
  Mic,
  MicOff,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  Settings2,
  ShieldCheck,
  Sparkles,
  Volume2,
  VolumeX,
  Wrench,
  X,
  Zap,
} from 'lucide-react';
import {
  HARNESS_OPTIONAL_API_PROVIDERS,
  type HarnessAxisToolId,
  type HarnessLayer,
  type HarnessProjectDescriptor,
  type HarnessRunResult,
  type QwenWireProtocol,
} from '../kernel/qwenSimpleToolHarness';
import { listDriveCadFiles } from '../services/googleDriveProjects';
import type {
  AgentProviderId,
  GoogleDriveFolderFile,
  LocalLlmRecommendation,
  McpEyeEvent,
  SystemResourceSnapshot,
  VoiceActionIntent,
} from '../types/cad';

export interface HarnessProviderEnvStatus {
  id: string;
  envKeyConfigured: boolean;
}

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}

interface SpeechRecognitionResultLike {
  0: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike {
  results: ArrayLike<SpeechRecognitionResultLike>;
}

interface SpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((ev: SpeechRecognitionEventLike) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

export interface AgentHarnessDockProps {
  layer: HarnessLayer;
  title?: string;
  defaultExpanded?: boolean;
  initialSubView?: 'chat' | 'trajectory' | 'qwen-inspector';
  selectedEngineId: AgentProviderId | 'openai';
  onSelectEngine: (id: AgentProviderId | 'openai') => void;
  protocol?: QwenWireProtocol;
  onChangeProtocol?: (protocol: QwenWireProtocol) => void;
  projects: HarnessProjectDescriptor[];
  activeProjectId?: string;
  onSwitchDynamicProject: (projectId: string, layer: HarnessLayer) => Promise<void>;
  onCreateDynamicProject?: (name: string, layer: HarnessLayer) => Promise<void>;
  onRunHarness: (
    layer: HarnessLayer,
    prompt: string,
    protocolOverride?: QwenWireProtocol
  ) => Promise<HarnessRunResult>;
  onOpenAxisTool?: (tool: HarnessAxisToolId) => void;
  history: {
    id: string;
    prompt: string;
    result: HarnessRunResult;
  }[];
  sessionApiKeys: Record<string, string>;
  onChangeSessionApiKey: (providerId: string, keyValue: string) => void;
  customBaseUrls: Record<string, string>;
  onChangeCustomBaseUrl: (providerId: string, baseUrl: string) => void;
  providerEnvStatuses?: HarnessProviderEnvStatus[];
  mcpEyeEvents?: McpEyeEvent[];
  systemResources?: SystemResourceSnapshot | null;
  localLlmRec?: LocalLlmRecommendation | null;
  localQwenStatus?: {
    installed: boolean;
    ragExamplesCount: number;
    ready: boolean;
    modelSizeBytes?: number;
  } | null;
  onSyncQwenRag?: () => Promise<string>;
  onVoiceTranscript?: (transcript: string) => VoiceActionIntent;
  googleUserEmail?: string | null;
  googleAccessToken?: string | null;
  sessionToken?: string | null;
  offlineMode?: boolean;
  onOpenDriveMatch?: (file: GoogleDriveFolderFile) => Promise<void>;
  cadResetCount?: number;
  caeResetCount?: number;
  camRestartCount?: number;
}

const LAYER_LABELS: Record<
  HarnessLayer,
  {
    label: string;
    accent: string;
    quickPrompts: { label: string; cmd: string }[];
    axisTools: { id: HarnessAxisToolId; label: string }[];
    sampleJson: string;
  }
> = {
  cad: {
    label: 'CAD · Geometria, Grafo & SDK',
    accent: 'text-sky-300 border-sky-400/40 bg-sky-500/10',
    quickPrompts: [
      { label: 'Rotor Blisk UGEE1000BR (LPBF)', cmd: 'gerar rotor UGEE1000BR Blisk LPBF' },
      { label: 'Desenha Engrenagem M2 Z24', cmd: 'desenha uma peça cad no scoobiii/parametrIX' },
      { label: 'Trocar → Garfo Downhill', cmd: 'trocar projeto para garfo downhill' },
      { label: 'Trocar → Rack Frostbite 1MW', cmd: 'trocar projeto para rack frostbite 1 mw' },
    ],
    axisTools: [
      { id: 'grasshopper', label: 'Grafo Nodal (Grasshopper)' },
      { id: 'files', label: 'Arquivos CAD' },
      { id: 'plugins', label: 'Plugins SDK' },
      { id: 'wizard-cad', label: 'Novo CAD' },
      { id: 'reset-cad', label: 'Reiniciar CAD' },
    ],
    sampleJson: '{"axis":"cad","demand":"abrir grasshopper e revisar malha","protocol":"simpletool-wire"}',
  },
  cae: {
    label: 'CAE · FEA, Fadiga, LCA & Frostbite',
    accent: 'text-emerald-300 border-emerald-400/40 bg-emerald-500/10',
    quickPrompts: [
      { label: 'Rodar FEA + Otimizar Curvatura', cmd: 'rodar FEA e otimizar curvatura massa' },
      { label: 'Avaliar Carbono + Hélice', cmd: 'trocar projeto para helice titanio e avaliar carbono' },
      { label: 'Abrir Frostbite 1MW 800VDC', cmd: 'abrir painel frostbite 1 mw' },
    ],
    axisTools: [
      { id: 'frostbite', label: 'Frostbite 1MW 800VDC' },
      { id: 'wizard-cae', label: 'Novo CAE' },
      { id: 'reset-cae', label: 'Reiniciar CAE' },
    ],
    sampleJson: '{"axis":"cae","demand":"rodar FEA verificar seguranca","protocol":"compact-json"}',
  },
  cam: {
    label: 'CAM · Toolpath & Robótica',
    accent: 'text-amber-300 border-amber-400/40 bg-amber-500/10',
    quickPrompts: [
      { label: 'Pó Metálico LPBF + Reiniciar', cmd: 'modo po metalico e reiniciar cam' },
      { label: 'Resina SLA UV + Reiniciar', cmd: 'modo resina sla e reiniciar cam' },
      { label: 'Robô KUKA 6-Eixos KRL', cmd: 'ativar kuka 6 eixos e gerar gcode' },
      { label: 'Laser 4 kW', cmd: 'ativar laser e reiniciar cam' },
    ],
    axisTools: [
      { id: 'wizard-cam', label: 'Novo Job CAM' },
      { id: 'restart-cam', label: 'Reiniciar CAM' },
    ],
    sampleJson: '{"axis":"cam","demand":"modo po metalico lpbf reiniciar","protocol":"simpletool-wire"}',
  },
  erp: {
    label: 'Chat Público · WebRTC, ERP & BI',
    accent: 'text-violet-300 border-violet-400/40 bg-violet-500/10',
    quickPrompts: [
      { label: 'Lote 25 un · Simples Nacional', cmd: 'lote 25 un simples margem 32' },
      { label: 'Lucro Real + Gravar Pedido', cmd: 'lote 15 un lucro real registrar pedido' },
      { label: 'Modal Ferroviário + Rack', cmd: 'trocar projeto para rack frostbite lote 10 un ferro' },
    ],
    axisTools: [
      { id: 'public-chat', label: 'Salas Chat Público' },
      { id: 'wizard-cad', label: 'Novo Projeto' },
    ],
    sampleJson: '{"axis":"erp","demand":"lote 20 un simples margem 30","protocol":"compact-json"}',
  },
};

export const AgentHarnessDock: React.FC<AgentHarnessDockProps> = ({
  layer,
  title,
  defaultExpanded = false,
  initialSubView = 'chat',
  selectedEngineId,
  onSelectEngine,
  protocol: controlledProtocol,
  onChangeProtocol,
  projects,
  activeProjectId,
  onSwitchDynamicProject,
  onCreateDynamicProject,
  onRunHarness,
  onOpenAxisTool,
  history,
  sessionApiKeys,
  onChangeSessionApiKey,
  customBaseUrls,
  onChangeCustomBaseUrl,
  providerEnvStatuses = [],
  mcpEyeEvents = [],
  systemResources = null,
  localLlmRec = null,
  localQwenStatus = null,
  onSyncQwenRag,
  onVoiceTranscript,
  googleUserEmail = null,
  googleAccessToken = null,
  sessionToken = null,
  offlineMode = false,
  onOpenDriveMatch,
  cadResetCount = 0,
  caeResetCount = 0,
  camRestartCount = 0,
}) => {
  const [expanded, setExpanded] = useState(defaultExpanded);
  const [subView, setSubView] = useState<'chat' | 'trajectory' | 'qwen-inspector'>(initialSubView);
  const [localProtocol, setLocalProtocol] = useState<QwenWireProtocol>('simpletool-wire');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [promptDraft, setPromptDraft] = useState('');
  const [jsonDemandDraft, setJsonDemandDraft] = useState(LAYER_LABELS[layer].sampleJson);
  const [busy, setBusy] = useState(false);
  const [ragSyncBusy, setRagSyncBusy] = useState(false);
  const [hermesSummary, setHermesSummary] = useState<string | null>(null);
  const [driveSearchHits, setDriveSearchHits] = useState<GoogleDriveFolderFile[]>([]);
  const [driveOpeningId, setDriveOpeningId] = useState<string | null>(null);
  const [switchingProject, setSwitchingProject] = useState(false);
  const [newProjectModal, setNewProjectModal] = useState(false);
  const [newProjectTitle, setNewProjectTitle] = useState('');
  const [listening, setListening] = useState(false);
  const [ttsEnabled, setTtsEnabled] = useState(false);
  const [routeLogs, setRouteLogs] = useState<
    {
      timestamp?: string;
      source?: string;
      route?: string;
      tool?: string;
      fnId?: string;
      protocol?: string;
      wireBytes?: number;
      vucHash?: string;
      status?: string;
    }[]
  >([]);
  const [routeLogsCount, setRouteLogsCount] = useState(0);
  const [routeLogsLoading, setRouteLogsLoading] = useState(false);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);

  const loadRouteLogs = async () => {
    setRouteLogsLoading(true);
    try {
      const resp = await fetch('/api/harness/route-logs?limit=25');
      if (!resp.ok) return;
      const data = (await resp.json()) as {
        count?: number;
        entries?: {
          timestamp?: string;
          source?: string;
          route?: string;
          tool?: string;
          fnId?: string;
          protocol?: string;
          wireBytes?: number;
          vucHash?: string;
          status?: string;
        }[];
      };
      setRouteLogsCount(data.count ?? 0);
      setRouteLogs(data.entries ?? []);
    } catch {
      // Ignore transient network errors
    } finally {
      setRouteLogsLoading(false);
    }
  };

  const activeProtocol = controlledProtocol ?? localProtocol;
  const setActiveProtocol = (next: QwenWireProtocol) => {
    setLocalProtocol(next);
    onChangeProtocol?.(next);
  };

  useEffect(() => {
    setSubView(initialSubView);
  }, [initialSubView]);

  useEffect(() => {
    setJsonDemandDraft(LAYER_LABELS[layer].sampleJson);
  }, [layer]);

  useEffect(() => {
    if (expanded && subView === 'qwen-inspector') {
      void loadRouteLogs();
    }
  }, [expanded, subView, history.length]);

  const layerMeta = LAYER_LABELS[layer];
  const currentEngineMeta =
    HARNESS_OPTIONAL_API_PROVIDERS.find((p) => p.id === selectedEngineId) ??
    HARNESS_OPTIONAL_API_PROVIDERS[0];

  const activeProject = useMemo(
    () => projects.find((p) => p.id === activeProjectId) ?? projects[0] ?? null,
    [projects, activeProjectId]
  );

  const latestEntry = history[0] ?? null;

  const speakFeedback = (text: string) => {
    if (!ttsEnabled || typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    try {
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(text);
      utter.lang = 'pt-BR';
      utter.rate = 1.05;
      window.speechSynthesis.speak(utter);
    } catch {
      // Headless fallback
    }
  };

  const handleSubmitPrompt = async (
    rawPrompt?: string,
    protocolOverride?: QwenWireProtocol
  ) => {
    const clean = (rawPrompt ?? promptDraft).trim();
    if (!clean || busy) return;
    setBusy(true);
    setExpanded(true);
    try {
      const res = await onRunHarness(layer, clean, protocolOverride ?? activeProtocol);
      speakFeedback(res.reply.slice(0, 180));
      if (!rawPrompt) setPromptDraft('');
    } finally {
      setBusy(false);
    }
  };

  const handleToggleVoice = () => {
    if (listening && recognitionRef.current) {
      recognitionRef.current.stop();
      setListening(false);
      return;
    }

    const win = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionLike;
      webkitSpeechRecognition?: new () => SpeechRecognitionLike;
    };
    const RecCtor = win.SpeechRecognition || win.webkitSpeechRecognition;
    if (!RecCtor) {
      setExpanded(true);
      setHermesSummary(
        'Web Speech API indisponível neste navegador; digite ou envie JSON pelo Chat ParametrIX.'
      );
      return;
    }

    const rec = new RecCtor();
    rec.lang = 'pt-BR';
    rec.interimResults = false;
    rec.maxAlternatives = 1;
    rec.onresult = (ev) => {
      const transcript = ev.results?.[0]?.[0]?.transcript ?? '';
      if (transcript) {
        const intent = onVoiceTranscript?.(transcript);
        if (intent && intent.matched && intent.action !== 'agent-query') {
          speakFeedback(intent.feedbackText);
          setHermesSummary(`Comando de voz: ${intent.feedbackText}`);
        } else {
          void handleSubmitPrompt(transcript);
        }
      }
      setListening(false);
    };
    rec.onerror = () => setListening(false);
    rec.onend = () => setListening(false);
    recognitionRef.current = rec;
    setListening(true);
    rec.start();
  };

  const handleSearchHermesAndDrive = async (rawQuery?: string) => {
    const query = (rawQuery ?? promptDraft).trim() || 'status cam qwen 0.5b vuc';
    setExpanded(true);
    setBusy(true);
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (sessionToken) headers.Authorization = `Bearer ${sessionToken}`;
      const [resp, driveMatches] = await Promise.all([
        fetch('/api/hermes/search', {
          method: 'POST',
          credentials: 'include',
          headers,
          body: JSON.stringify({
            query,
            includeWeb: !offlineMode || /https?:\/\//i.test(query),
            maxResults: 4,
            googleUserEmail: googleUserEmail || undefined,
            googleDriveActive: Boolean(googleAccessToken),
          }),
        }),
        googleAccessToken
          ? listDriveCadFiles(googleAccessToken, query).catch(() => [] as GoogleDriveFolderFile[])
          : Promise.resolve([] as GoogleDriveFolderFile[]),
      ]);
      setDriveSearchHits(driveMatches.slice(0, 5));
      const data = (await resp.json()) as {
        compactSummaryText?: string;
        specialistProfile?: { title?: string };
        vucCertificate?: { vuc_id?: string };
        error?: string;
      };
      const driveSuffix =
        driveMatches.length > 0 ? ` · ${driveMatches.length} arquivo(s) no Google Drive` : '';
      const summary = data.compactSummaryText
        ? `[Hermes RAG · ${data.specialistProfile?.title ?? 'Qwen 0.5B'}${driveSuffix}] ${data.compactSummaryText.replace(/\n+/g, ' | ')}`
        : data.error || 'Busca Hermes executada no Super-RAG local.';
      setHermesSummary(summary);
    } catch {
      setDriveSearchHits([]);
      setHermesSummary('Busca Hermes offline executada sobre catálogo local.');
    } finally {
      setBusy(false);
    }
  };

  const handleProjectSelect = async (nextId: string) => {
    if (!nextId || switchingProject) return;
    setSwitchingProject(true);
    try {
      await onSwitchDynamicProject(nextId, layer);
    } finally {
      setSwitchingProject(false);
    }
  };

  const renderResetBadge = (toolId: HarnessAxisToolId, label: string) => {
    if (toolId === 'reset-cad' && cadResetCount > 0) return `${label} (#${cadResetCount})`;
    if (toolId === 'reset-cae' && caeResetCount > 0) return `${label} (#${caeResetCount})`;
    if (toolId === 'restart-cam' && camRestartCount > 0) return `${label} (#${camRestartCount})`;
    return label;
  };

  return (
    <div className="bg-[#0e131c] border border-white/12 rounded-xl overflow-hidden text-xs">
      {/* Compact Header Bar */}
      <div className="px-3 py-2 bg-[#131924] border-b border-white/10 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0 flex-wrap">
          <span className={`px-2 py-0.5 rounded border text-[10px] font-mono-tabular font-semibold ${layerMeta.accent}`}>
            {title || layerMeta.label}
          </span>
          <span className="text-[11px] font-mono-tabular text-emerald-300 flex items-center gap-1">
            <Cpu className="w-3.5 h-3.5 shrink-0" />
            {currentEngineMeta.id === 'local-llm'
              ? 'Qwen 0.5B SimpleTool'
              : currentEngineMeta.label}
          </span>
          {latestEntry && (
            <span className="hidden sm:inline-flex items-center gap-1 text-[10px] font-mono-tabular text-sky-300">
              {latestEntry.result.qwenPacket.speedupFactor}× {latestEntry.result.qwenPacket.protocol} ·{' '}
              {latestEntry.result.compressionStats.decodedHeadLatencyMs} ms
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5 flex-wrap">
          {/* Dynamic Backend Project Selector */}
          <div className="flex items-center gap-1 bg-[#090d14] border border-white/12 rounded px-1.5 py-0.5">
            <FolderGit2 className="w-3 h-3 text-sky-400 shrink-0" />
            <select
              aria-label={`Projeto dinâmico do backend (${layer.toUpperCase()})`}
              value={activeProject?.id ?? ''}
              disabled={switchingProject}
              onChange={(e) => void handleProjectSelect(e.target.value)}
              className="bg-transparent text-[11px] text-slate-100 outline-none cursor-pointer max-w-[165px] sm:max-w-[210px]"
            >
              {projects.map((p) => (
                <option key={p.id} value={p.id} className="bg-[#0b0f17] text-slate-100">
                  {p.source === 'sqlite-project' ? `[SQLite] ${p.title}` : p.title}
                </option>
              ))}
            </select>
            {switchingProject && <RefreshCw className="w-3 h-3 text-sky-400 animate-spin" />}
          </div>

          {onCreateDynamicProject && (
            <button
              type="button"
              onClick={() => {
                setExpanded(true);
                setNewProjectModal((v) => !v);
              }}
              className="px-1.5 py-1 rounded border border-white/12 bg-[#090d14] text-slate-300 hover:text-white cursor-pointer"
              title="Criar novo projeto dinâmico no backend SQLite"
            >
              <Plus className="w-3 h-3" />
            </button>
          )}

          <button
            type="button"
            onClick={() => setSettingsOpen(true)}
            className="px-2 py-1 rounded border border-white/12 bg-[#090d14] text-slate-200 hover:border-sky-400/50 flex items-center gap-1 text-[10px] font-medium cursor-pointer"
            title="Configurações do Harness (Qwen 0.5B padrão ou API Key opcional)"
          >
            <Settings2 className="w-3 h-3 text-amber-400" />
            <span className="hidden sm:inline">Motor &amp; Chaves</span>
          </button>

          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            className="px-2 py-1 rounded border border-sky-400/35 bg-sky-500/12 text-sky-200 hover:bg-sky-500/20 flex items-center gap-1 text-[10px] font-semibold cursor-pointer"
          >
            {expanded ? (
              <>
                <ChevronUp className="w-3 h-3" />
                Recolher
              </>
            ) : (
              <>
                <ChevronDown className="w-3 h-3" />
                Chat &amp; Qwen Inspector ({history.length})
              </>
            )}
          </button>
        </div>
      </div>

      {/* Quick Inline Create SQLite Project Bar */}
      {newProjectModal && onCreateDynamicProject && (
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (!newProjectTitle.trim()) return;
            setSwitchingProject(true);
            try {
              await onCreateDynamicProject(newProjectTitle.trim(), layer);
              setNewProjectTitle('');
              setNewProjectModal(false);
            } finally {
              setSwitchingProject(false);
            }
          }}
          className="px-3 py-2 bg-[#0a0f17] border-b border-white/10 flex flex-wrap items-center gap-2"
        >
          <input
            type="text"
            value={newProjectTitle}
            onChange={(e) => setNewProjectTitle(e.target.value)}
            placeholder="Nome do novo projeto dinâmico no backend..."
            className="flex-1 min-w-[180px] px-2.5 py-1 text-[11px] bg-[#06090e] border border-white/15 rounded text-slate-100 outline-none focus:border-sky-400"
          />
          <button
            type="submit"
            disabled={switchingProject}
            className="px-2.5 py-1 text-[11px] font-semibold bg-sky-500 text-slate-950 rounded hover:bg-sky-400 cursor-pointer disabled:opacity-50"
          >
            Criar &amp; Alternar
          </button>
          <button
            type="button"
            onClick={() => setNewProjectModal(false)}
            className="px-2 py-1 text-[11px] text-slate-400 hover:text-white cursor-pointer"
          >
            Cancelar
          </button>
        </form>
      )}

      {/* Expanded Unified Chat ParametrIX Harness + Trajetória + Qwen Inspector */}
      {expanded && (
        <div className="p-3 space-y-2.5">
          {/* Sub-tabs: Chat ParametrIX | Trajetória | Qwen Inspector */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/8 pb-2">
            <div className="flex items-center gap-1 flex-wrap">
              <button
                type="button"
                onClick={() => setSubView('chat')}
                className={`px-2.5 py-1 rounded text-[11px] font-semibold flex items-center gap-1 cursor-pointer transition-colors ${
                  subView === 'chat'
                    ? 'bg-sky-500/20 text-sky-200 border border-sky-400/50'
                    : 'text-slate-400 hover:text-slate-200 border border-transparent'
                }`}
              >
                <MessageSquare className="w-3 h-3" />
                Chat ParametrIX
              </button>
              <button
                type="button"
                onClick={() => setSubView('trajectory')}
                className={`px-2.5 py-1 rounded text-[11px] font-semibold flex items-center gap-1 cursor-pointer transition-colors ${
                  subView === 'trajectory'
                    ? 'bg-emerald-500/20 text-emerald-200 border border-emerald-400/50'
                    : 'text-slate-400 hover:text-slate-200 border border-transparent'
                }`}
              >
                <Activity className="w-3 h-3" />
                Trajetória ({latestEntry ? latestEntry.result.trajectory.length : 0})
              </button>
              <button
                type="button"
                onClick={() => setSubView('qwen-inspector')}
                className={`px-2.5 py-1 rounded text-[11px] font-semibold flex items-center gap-1 cursor-pointer transition-colors ${
                  subView === 'qwen-inspector'
                    ? 'bg-amber-500/20 text-amber-200 border border-amber-400/50'
                    : 'text-slate-400 hover:text-slate-200 border border-transparent'
                }`}
              >
                <Code2 className="w-3 h-3" />
                Qwen Inspector · MCP ({mcpEyeEvents.length})
              </button>
            </div>

            <div className="flex items-center gap-1.5 text-[10px] font-mono-tabular">
              <span className="text-slate-400">Protocolo Qwen:</span>
              <button
                type="button"
                onClick={() => setActiveProtocol('simpletool-wire')}
                className={`px-2 py-0.5 rounded border cursor-pointer ${
                  activeProtocol === 'simpletool-wire'
                    ? 'border-emerald-400/60 bg-emerald-500/15 text-emerald-200 font-semibold'
                    : 'border-white/12 bg-[#090d14] text-slate-400 hover:text-slate-200'
                }`}
              >
                STv1 Wire (Mais Rápido)
              </button>
              <button
                type="button"
                onClick={() => setActiveProtocol('compact-json')}
                className={`px-2 py-0.5 rounded border cursor-pointer ${
                  activeProtocol === 'compact-json'
                    ? 'border-sky-400/60 bg-sky-500/15 text-sky-200 font-semibold'
                    : 'border-white/12 bg-[#090d14] text-slate-400 hover:text-slate-200'
                }`}
              >
                JSON Compacto
              </button>
            </div>
          </div>

          {subView === 'chat' && (
            <>
              {/* Axis-Integrated Tools Strip (replaces loose top-menu modules) */}
              {onOpenAxisTool && (
                <div className="flex flex-wrap items-center gap-1.5 pb-1 border-b border-white/6">
                  <span className="text-[10px] font-mono-tabular text-slate-400 flex items-center gap-1 mr-1">
                    <Wrench className="w-3 h-3 text-sky-400" />
                    Eixo {layer.toUpperCase()}:
                  </span>
                  {layerMeta.axisTools.map((tool) => (
                    <button
                      key={tool.id}
                      type="button"
                      onClick={() => onOpenAxisTool(tool.id)}
                      className="px-2 py-1 text-[10px] font-medium bg-[#141a24] border border-white/12 text-slate-200 hover:border-sky-400/50 hover:text-sky-200 rounded flex items-center gap-1 cursor-pointer"
                    >
                      {tool.id.startsWith('reset') || tool.id === 'restart-cam' ? (
                        <RotateCcw className="w-3 h-3 text-amber-400" />
                      ) : null}
                      {renderResetBadge(tool.id, tool.label)}
                    </button>
                  ))}
                </div>
              )}

              {/* Chat Feed */}
              <div className="max-h-56 overflow-y-auto space-y-2 pr-1">
                {history.length === 0 ? (
                  <div className="p-2.5 rounded-lg bg-[#090d14] border border-white/8 text-[11px] text-slate-300 space-y-1">
                    <div className="flex items-center gap-1.5 text-sky-300 font-semibold">
                      <Sparkles className="w-3.5 h-3.5" />
                      Chat ParametrIX Harness + Qwen Inspector ({layer.toUpperCase()})
                    </div>
                    <p className="text-slate-400">
                      Projeto ativo: <strong className="text-slate-200">{activeProject?.title}</strong>. Envie demandas em linguagem natural ou JSON direto (ex:{' '}
                      <code className="text-sky-300 font-mono-tabular">{layerMeta.sampleJson}</code>) — o Harness compila o pacote <strong className="text-emerald-300">{activeProtocol}</strong> e encaminha ao Qwen com prova VUC.
                    </p>
                  </div>
                ) : (
                  history.slice(0, 6).map((item) => (
                    <div key={item.id} className="space-y-1.5">
                      <div className="flex justify-end">
                        <div className="px-2.5 py-1.5 rounded-lg bg-sky-500/15 border border-sky-400/35 text-slate-100 text-[11px] max-w-[90%] font-mono-tabular">
                          {item.result.demandMode === 'json' ? '[JSON] ' : ''}
                          {item.prompt}
                        </div>
                      </div>
                      <div className="p-2.5 rounded-lg bg-[#090d14] border border-white/10 space-y-1.5">
                        <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] font-mono-tabular">
                          <span className="text-emerald-300 font-semibold flex items-center gap-1">
                            <Bot className="w-3 h-3" />
                            {item.result.engineLabel} · {item.result.activeProject.title}
                          </span>
                          <span className="text-slate-400">
                            {item.result.qwenPacket.protocol} ({item.result.qwenPacket.wireBytes} B ·{' '}
                            {item.result.qwenPacket.speedupFactor}×) ·{' '}
                            <span className="text-emerald-400">{item.result.vucHash.slice(0, 12)}</span>
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-200 whitespace-pre-wrap leading-relaxed">
                          {item.result.reply}
                        </p>
                        {item.result.actionsToApply.length > 0 && (
                          <div className="flex flex-wrap gap-2 pt-0.5 text-[10px] font-mono-tabular text-emerald-300">
                            {item.result.actionsToApply.map((act, idx) => (
                              <span key={`${item.id}-act-${idx}`}>✓ {act.type}</span>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  ))
                )}
              </div>

              {hermesSummary && (
                <div className="p-2 rounded bg-[#090d14] border border-emerald-400/25 text-[11px] font-mono-tabular text-emerald-200 flex items-center justify-between gap-2">
                  <span className="truncate">{hermesSummary}</span>
                  <button
                    type="button"
                    onClick={() => setHermesSummary(null)}
                    className="text-slate-400 hover:text-white shrink-0 cursor-pointer"
                  >
                    limpar
                  </button>
                </div>
              )}

              {driveSearchHits.length > 0 && onOpenDriveMatch && (
                <div className="p-2 bg-[#090d14] border border-sky-400/25 rounded flex flex-wrap items-center gap-1.5 text-[11px]">
                  <span className="text-sky-300 font-semibold flex items-center gap-1 mr-1">
                    <Cloud className="w-3 h-3" />
                    Google Drive ({googleUserEmail || 'ativo'}):
                  </span>
                  {driveSearchHits.map((df) => (
                    <button
                      key={df.id}
                      type="button"
                      disabled={driveOpeningId === df.id}
                      onClick={() => {
                        setDriveOpeningId(df.id);
                        void onOpenDriveMatch(df)
                          .then(() =>
                            setHermesSummary(`Arquivo "${df.name}" carregado do Google Drive.`)
                          )
                          .finally(() => setDriveOpeningId(null));
                      }}
                      className="px-2 py-0.5 bg-[#141a24] border border-sky-400/40 text-sky-200 hover:bg-sky-500/20 rounded font-mono-tabular text-[10px] cursor-pointer disabled:opacity-50"
                    >
                      {driveOpeningId === df.id ? 'Importando...' : `Importar: ${df.name}`}
                    </button>
                  ))}
                </div>
              )}

              {/* Unified Prompt Form (Text, JSON, Voice & Hermes RAG Search) */}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void handleSubmitPrompt();
                }}
                className="flex flex-wrap items-center gap-1.5"
              >
                <input
                  type="text"
                  value={promptDraft}
                  onChange={(e) => setPromptDraft(e.target.value)}
                  placeholder={`Demanda em texto ou JSON (${layer.toUpperCase()} · ex: abrir grasshopper, rodar FEA, modo po metalico)...`}
                  className="flex-1 min-w-[200px] px-2.5 py-1.5 text-[11px] bg-[#080b10] border border-white/15 rounded-lg text-slate-100 outline-none focus:border-sky-400"
                />
                <button
                  type="button"
                  onClick={handleToggleVoice}
                  className={`px-2 py-1.5 text-[11px] rounded-lg border flex items-center gap-1 cursor-pointer ${
                    listening
                      ? 'border-rose-400 bg-rose-500/20 text-rose-200'
                      : 'border-white/15 bg-[#141a24] text-slate-200 hover:border-sky-400/50'
                  }`}
                  title="Comando por voz PT-BR"
                >
                  {listening ? <MicOff className="w-3.5 h-3.5" /> : <Mic className="w-3.5 h-3.5 text-sky-400" />}
                </button>
                <button
                  type="button"
                  onClick={() => setTtsEnabled((v) => !v)}
                  className="px-2 py-1.5 text-[11px] rounded-lg border border-white/15 bg-[#141a24] text-slate-300 hover:text-white cursor-pointer"
                  title={ttsEnabled ? 'Silenciar voz' : 'Ativar resposta em voz'}
                >
                  {ttsEnabled ? <Volume2 className="w-3.5 h-3.5 text-sky-400" /> : <VolumeX className="w-3.5 h-3.5 text-slate-500" />}
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleSearchHermesAndDrive()}
                  className="px-2.5 py-1.5 text-[11px] font-medium bg-[#141a24] border border-emerald-400/40 text-emerald-200 rounded-lg hover:bg-emerald-500/15 disabled:opacity-50 flex items-center gap-1 cursor-pointer"
                  title="Buscar no Super-RAG local e Google Drive"
                >
                  <Search className="w-3 h-3" />
                  RAG/Drive
                </button>
                <button
                  type="submit"
                  disabled={busy || !promptDraft.trim()}
                  className="px-3 py-1.5 text-[11px] font-semibold bg-sky-500 text-slate-950 rounded-lg hover:bg-sky-400 disabled:opacity-50 flex items-center gap-1 cursor-pointer"
                >
                  <Send className="w-3 h-3" />
                  {busy ? 'Despachando...' : 'Executar'}
                </button>
              </form>

              <div className="flex flex-wrap gap-1.5">
                {layerMeta.quickPrompts.map((chip) => (
                  <button
                    key={chip.label}
                    type="button"
                    disabled={busy}
                    onClick={() => void handleSubmitPrompt(chip.cmd)}
                    className="px-2 py-0.5 text-[10px] font-mono-tabular bg-[#141a24] border border-white/10 text-slate-300 hover:border-sky-400 hover:text-sky-200 rounded cursor-pointer disabled:opacity-50"
                  >
                    {chip.label}
                  </button>
                ))}
              </div>
            </>
          )}

          {subView === 'trajectory' && (
            <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
              {!latestEntry ? (
                <div className="p-3 rounded-lg bg-[#090d14] border border-white/8 text-[11px] text-slate-400">
                  Execute qualquer demanda no Chat ParametrIX para inspecionar a trajetória completa SimpleTool + Prova VUC.
                </div>
              ) : (
                <>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    <div className="p-2 rounded bg-[#090d14] border border-white/10">
                      <div className="text-[9px] text-slate-400">Compressão Schema</div>
                      <div className="text-xs font-mono-tabular font-semibold text-sky-300">
                        {latestEntry.result.compressionStats.rawChars} → {latestEntry.result.compressionStats.compressedChars} ch ({latestEntry.result.compressionStats.compressionRatio}×)
                      </div>
                    </div>
                    <div className="p-2 rounded bg-[#090d14] border border-white/10">
                      <div className="text-[9px] text-slate-400">Protocolo Wire</div>
                      <div className="text-xs font-mono-tabular font-semibold text-emerald-300">
                        {latestEntry.result.qwenPacket.wireBytes} B ({latestEntry.result.qwenPacket.speedupFactor}×)
                      </div>
                    </div>
                    <div className="p-2 rounded bg-[#090d14] border border-white/10">
                      <div className="text-[9px] text-slate-400">Projeto Ativo</div>
                      <div className="text-xs font-mono-tabular font-semibold text-slate-100 truncate">
                        {latestEntry.result.activeProject.title}
                      </div>
                    </div>
                    <div className="p-2 rounded bg-[#090d14] border border-white/10">
                      <div className="text-[9px] text-slate-400">Contrato VUC</div>
                      <div className="text-xs font-mono-tabular font-semibold text-emerald-400 flex items-center gap-1">
                        <ShieldCheck className="w-3 h-3" />
                        {latestEntry.result.vucHash.slice(0, 14)}
                      </div>
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    {latestEntry.result.trajectory.map((step) => (
                      <div
                        key={`traj-${step.stepIndex}-${step.toolName}`}
                        className="p-2 rounded-lg bg-[#090d14] border border-white/10 space-y-1"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] font-mono-tabular">
                          <span className="text-sky-300 font-semibold flex items-center gap-1.5">
                            <GitBranch className="w-3 h-3" />
                            #{step.stepIndex} [{step.phase}] · {step.toolName}
                          </span>
                          <span className="text-emerald-300">{step.durationMs} ms · OK</span>
                        </div>
                        <div className="text-[11px] text-slate-200">{step.resultSummary}</div>
                        <div className="text-[10px] font-mono-tabular text-slate-400 break-all">
                          args: {JSON.stringify(step.args)}
                        </div>
                      </div>
                    ))}
                  </div>
                </>
              )}
            </div>
          )}

          {subView === 'qwen-inspector' && (
            <div className="space-y-3 max-h-96 overflow-y-auto pr-1">
              {/* Protocol Telemetry & Dispatch Inspector */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-2.5">
                <div className="p-2.5 rounded-lg bg-[#090d14] border border-white/10 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-semibold text-amber-300 flex items-center gap-1.5">
                      <Zap className="w-3.5 h-3.5" />
                      Despacho Rápido Qwen ({activeProtocol})
                    </span>
                    {latestEntry && (
                      <span className="text-[10px] font-mono-tabular text-emerald-300">
                        {latestEntry.result.qwenPacket.rawVerboseBytes}B → {latestEntry.result.qwenPacket.wireBytes}B ({latestEntry.result.qwenPacket.speedupFactor}× · -{latestEntry.result.qwenPacket.estimatedTokensSaved} tok)
                      </span>
                    )}
                  </div>

                  {latestEntry ? (
                    <div className="space-y-1.5 text-[10px] font-mono-tabular">
                      <div>
                        <div className="text-slate-400 mb-0.5">Wire STv1 (Protocolo Ultra-Rápido):</div>
                        <pre className="p-2 rounded bg-[#05080d] border border-emerald-400/25 text-emerald-200 whitespace-pre-wrap break-all">
                          {latestEntry.result.qwenPacket.wirePayload}
                        </pre>
                      </div>
                      <div>
                        <div className="text-slate-400 mb-0.5">JSON Compacto Encaminhado ao Qwen:</div>
                        <pre className="p-2 rounded bg-[#05080d] border border-sky-400/25 text-sky-200 whitespace-pre-wrap break-all">
                          {latestEntry.result.qwenPacket.compactJson}
                        </pre>
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2 text-slate-400">
                        <span>
                          Transporte:{' '}
                          <strong className="text-slate-200">
                            {latestEntry.result.qwenPacket.qwenTransport}
                          </strong>
                        </span>
                        <span>
                          Qwen direto:{' '}
                          <strong className={latestEntry.result.qwenPacket.forwardedToQwen ? 'text-emerald-300' : 'text-amber-300'}>
                            {latestEntry.result.qwenPacket.forwardedToQwen ? 'ACK Qwen recebido' : 'Fastpath Local Determinístico'}
                          </strong>
                        </span>
                      </div>
                      {latestEntry.result.qwenPacket.qwenResponseJson && (
                        <pre className="p-2 rounded bg-[#05080d] border border-white/10 text-amber-200 whitespace-pre-wrap break-all">
                          {latestEntry.result.qwenPacket.qwenResponseJson}
                        </pre>
                      )}
                    </div>
                  ) : (
                    <p className="text-[11px] text-slate-400">
                      Envie uma demanda em texto ou JSON ao lado para inspecionar os bytes STv1 Wire vs JSON Compacto.
                    </p>
                  )}
                </div>

                {/* Direct JSON / Wire Demand Sender + Qwen Core / RAG Sync */}
                <div className="p-2.5 rounded-lg bg-[#090d14] border border-white/10 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-semibold text-sky-300 flex items-center gap-1.5">
                      <Code2 className="w-3.5 h-3.5" />
                      Enviar Demanda JSON Direto ao Harness
                    </span>
                    {onSyncQwenRag && (
                      <button
                        type="button"
                        disabled={ragSyncBusy}
                        onClick={() => {
                          setRagSyncBusy(true);
                          void onSyncQwenRag()
                            .then((msg) => setHermesSummary(msg))
                            .finally(() => setRagSyncBusy(false));
                        }}
                        className="px-2 py-1 rounded border border-sky-400/40 bg-sky-500/15 text-sky-200 hover:bg-sky-500/25 text-[10px] font-medium disabled:opacity-50 cursor-pointer"
                      >
                        {ragSyncBusy ? 'Sincronizando...' : 'Sync RAG Qwen 0.5B'}
                      </button>
                    )}
                  </div>

                  <textarea
                    value={jsonDemandDraft}
                    onChange={(e) => setJsonDemandDraft(e.target.value)}
                    rows={3}
                    aria-label="Payload JSON de demanda para o Harness Qwen"
                    className="w-full p-2 rounded bg-[#05080d] border border-white/12 text-[10px] font-mono-tabular text-sky-200 outline-none focus:border-sky-400"
                  />
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <button
                      type="button"
                      disabled={busy || !jsonDemandDraft.trim()}
                      onClick={() => void handleSubmitPrompt(jsonDemandDraft, activeProtocol)}
                      className="px-3 py-1.5 rounded bg-amber-400 text-slate-950 font-semibold text-[11px] hover:bg-amber-300 disabled:opacity-50 cursor-pointer"
                    >
                      Despachar JSON → {activeProtocol}
                    </button>
                    {systemResources && localLlmRec && (
                      <span className="text-[10px] font-mono-tabular text-slate-400">
                        {localLlmRec.modelId} · RAM {systemResources.freeRamGb}GB ·{' '}
                        {localQwenStatus?.installed
                          ? `GGUF OK (${localQwenStatus.ragExamplesCount} RAG)`
                          : 'SimpleTool Nativo'}
                      </span>
                    )}
                  </div>
                </div>
              </div>

              {/* Olho MCP Integrated Stream */}
              <div className="p-2.5 rounded-lg bg-[#090d14] border border-emerald-400/25 space-y-1.5">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="font-semibold text-emerald-300 flex items-center gap-1.5">
                    <Eye className="w-3.5 h-3.5" />
                    Olho MCP em Tempo Real (Entradas MCP + Saídas Visuais)
                  </span>
                  <span className="font-mono-tabular text-[10px] text-slate-400">
                    {mcpEyeEvents.length} evento(s)
                  </span>
                </div>
                {mcpEyeEvents.length === 0 ? (
                  <p className="text-[11px] text-slate-500">
                    Nenhum evento registrado ainda nesta sessão. Acione CAD, FEA, CAM ou JSON Harness.
                  </p>
                ) : (
                  <div className="space-y-1 max-h-36 overflow-y-auto pr-1">
                    {mcpEyeEvents.slice(0, 8).map((evt) => (
                      <div
                        key={evt.id}
                        className="p-1.5 rounded bg-[#111620] border border-white/8 text-[10px] font-mono-tabular"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-sky-300 font-semibold">
                            [{evt.direction}] · {evt.source}
                          </span>
                          <span className="text-emerald-400">
                            {evt.vucHash.slice(0, 14)} · {evt.timestamp}
                          </span>
                        </div>
                        <div className="text-slate-300 truncate">{evt.summary}</div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Gravação Persistida de Rotas Harness + MCP (audit_logs/mcp_tool_routes.jsonl) */}
              <div className="p-2.5 rounded-lg bg-[#090d14] border border-sky-400/25 space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                  <span className="font-semibold text-sky-300 flex items-center gap-1.5">
                    <GitBranch className="w-3.5 h-3.5" />
                    Rotas Gravadas (`audit_logs/mcp_tool_routes.jsonl`) · {routeLogsCount} registro(s)
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={routeLogsLoading}
                      onClick={() => void loadRouteLogs()}
                      className="px-2 py-0.5 rounded border border-white/15 bg-[#111620] text-slate-200 hover:border-sky-400/50 text-[10px] cursor-pointer disabled:opacity-50"
                    >
                      {routeLogsLoading ? 'Lendo...' : 'Atualizar Rotas'}
                    </button>
                    {routeLogs.length > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          const content = routeLogs.map((r) => JSON.stringify(r)).join('\n');
                          const blob = new Blob([content], { type: 'application/x-ndjson' });
                          const url = URL.createObjectURL(blob);
                          const a = document.createElement('a');
                          a.href = url;
                          a.download = 'mcp_tool_routes.jsonl';
                          a.click();
                          URL.revokeObjectURL(url);
                        }}
                        className="px-2 py-0.5 rounded border border-emerald-400/40 bg-emerald-500/15 text-emerald-200 hover:bg-emerald-500/25 text-[10px] cursor-pointer"
                      >
                        Baixar JSONL
                      </button>
                    )}
                  </div>
                </div>
                {routeLogs.length === 0 ? (
                  <p className="text-[11px] text-slate-500">
                    Despache uma demanda no Harness ou MCP para gravar a rota no arquivo JSONL auditável.
                  </p>
                ) : (
                  <div className="space-y-1 max-h-32 overflow-y-auto pr-1">
                    {routeLogs.slice(0, 8).map((log, idx) => (
                      <div
                        key={`route-log-${idx}-${log.timestamp ?? ''}`}
                        className="p-1.5 rounded bg-[#111620] border border-white/8 text-[10px] font-mono-tabular flex flex-wrap items-center justify-between gap-2"
                      >
                        <span className="text-sky-200 truncate">
                          {log.source ?? 'mcp'} · {log.tool ?? log.fnId ?? log.route ?? 'exec'} ·{' '}
                          {log.protocol ?? 'JSON-RPC'}
                          {typeof log.wireBytes === 'number' ? ` (${log.wireBytes}B)` : ''}
                        </span>
                        <span className="text-emerald-400 shrink-0">
                          {log.status ?? 'PASS'} · {String(log.vucHash ?? '').slice(0, 12)}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Modal de Configurações do Harness (Modelos + Chaves Opcionais em Memória) */}
      {settingsOpen && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-3">
          <div className="w-full max-w-2xl bg-[#111620] border border-white/15 rounded-2xl overflow-hidden shadow-2xl max-h-[90vh] flex flex-col">
            <div className="px-4 py-3 border-b border-white/10 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Layers className="w-4 h-4 text-sky-400" />
                <h3 className="font-display text-sm font-bold text-slate-100">
                  Configurações do Harness · Qwen 0.5B Padrão + APIs Opcionais
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setSettingsOpen(false)}
                className="p-1 text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 overflow-y-auto space-y-3 text-xs">
              <div className="p-2.5 rounded-lg bg-emerald-500/10 border border-emerald-400/35 text-[11px] text-emerald-200">
                <strong>Zero-Install Padrão:</strong> o motor <strong>Qwen 0.5B + SimpleTool Harness</strong> roda nativamente com despacho <strong>STv1 Wire / JSON Compacto</strong>. Chaves de API abaixo são opcionais e ficam apenas na memória da sessão.
              </div>

              <div className="space-y-2">
                {HARNESS_OPTIONAL_API_PROVIDERS.map((prov) => {
                  const isSelected = selectedEngineId === prov.id;
                  const envStatus = providerEnvStatuses.find((s) => s.id === prov.id);
                  const sessionVal = sessionApiKeys[prov.id] ?? '';
                  const baseUrlVal = customBaseUrls[prov.id] ?? prov.defaultBaseUrl;
                  return (
                    <div
                      key={prov.id}
                      className={`p-3 rounded-xl border transition-colors space-y-2 ${
                        isSelected
                          ? 'border-sky-400/60 bg-sky-500/8'
                          : 'border-white/10 bg-[#0b0f17]'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <label className="flex items-center gap-2 cursor-pointer font-semibold text-slate-100">
                          <input
                            type="radio"
                            name="harness-engine-selector"
                            checked={isSelected}
                            onChange={() => onSelectEngine(prov.id as AgentProviderId | 'openai')}
                            className="accent-sky-400 cursor-pointer"
                          />
                          <span>{prov.label}</span>
                        </label>
                        <div className="flex items-center gap-1.5 text-[10px] font-mono-tabular">
                          {prov.envVarName ? (
                            <span
                              className={`px-1.5 py-0.5 rounded border ${
                                envStatus?.envKeyConfigured || sessionVal.trim()
                                  ? 'border-emerald-400/40 bg-emerald-500/10 text-emerald-300'
                                  : 'border-white/15 bg-white/5 text-slate-400'
                              }`}
                            >
                              {sessionVal.trim()
                                ? 'Chave na sessão'
                                : envStatus?.envKeyConfigured
                                  ? `${prov.envVarName} OK`
                                  : `${prov.envVarName} opcional`}
                            </span>
                          ) : (
                            <span className="px-1.5 py-0.5 rounded border border-emerald-400/40 bg-emerald-500/15 text-emerald-200">
                              Embutido · Ativo Offline/Online
                            </span>
                          )}
                        </div>
                      </div>

                      <p className="text-[11px] text-slate-400">{prov.description}</p>

                      {prov.kind !== 'embedded' && (
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                          <div>
                            <label className="block text-[10px] text-slate-400 mb-0.5 flex items-center gap-1">
                              <KeyRound className="w-3 h-3 text-amber-400" />
                              API Chave Opcional ({prov.envVarName || 'Local'})
                            </label>
                            <input
                              type="password"
                              autoComplete="off"
                              value={sessionVal}
                              onChange={(e) => onChangeSessionApiKey(prov.id, e.target.value)}
                              placeholder={`Deixe em branco para usar env (${prov.envVarName || 'nenhuma'})`}
                              className="w-full px-2.5 py-1.5 text-[11px] bg-[#070a0f] border border-white/12 rounded text-slate-100 font-mono-tabular outline-none focus:border-sky-400"
                            />
                          </div>
                          <div>
                            <label className="block text-[10px] text-slate-400 mb-0.5">
                              URL Base ({prov.kind === 'local-endpoint' ? 'localhost :8080/:11434' : 'Endpoint oficial HTTPS'})
                            </label>
                            <input
                              type="text"
                              value={baseUrlVal}
                              readOnly={prov.kind === 'frontier-key'}
                              onChange={(e) => onChangeCustomBaseUrl(prov.id, e.target.value)}
                              className="w-full px-2.5 py-1.5 text-[11px] bg-[#070a0f] border border-white/12 rounded text-slate-300 font-mono-tabular outline-none focus:border-sky-400"
                            />
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="px-4 py-3 border-t border-white/10 flex justify-end gap-2 bg-[#0c1017]">
              <button
                type="button"
                onClick={() => setSettingsOpen(false)}
                className="px-4 py-1.5 text-xs font-semibold bg-sky-500 text-slate-950 rounded-lg hover:bg-sky-400 cursor-pointer"
              >
                Aplicar &amp; Fechar
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
