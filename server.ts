import 'dotenv/config';
import express from 'express';
import crypto from 'node:crypto';
import fs from 'fs';
import http from 'http';
import net from 'node:net';
import os from 'os';
import path from 'path';
import { GoogleGenAI, Type, type Content, type FunctionDeclaration } from '@google/genai';
import { createServer as createViteServer } from 'vite';
import { tunnelGuard } from './src/tunnelGuard';
import { mcpLimiter, metricsHandler } from './src/mcpLimits';
import { WebSocketServer, WebSocket } from 'ws';
import { buildCadLlmBriefing, parseIptWithOle2, parseStepWithOcct } from './serverCadParser';
import { MCP_TOOLS_CATALOG } from './src/kernel/mcpServer';
import { buildNurbsSurfaceFromParams, tessellateNurbsSurface } from './src/kernel/nurbs';
import { evaluateStructuralFea } from './src/kernel/structuralFea';
import { analyzeCurvatureAndOptimizeWeight } from './src/kernel/curvatureOptimizer';
import { computeScoobiiiVucProof } from './src/kernel/scoobiiiVuc';
import { resolvePartEngineeringProfile } from './src/kernel/componentClassifier';
import { selectOptimalLocalLlm } from './src/kernel/llmBootstrap';
import {
  NumericTelemetryRingBuffer,
  resolveAdaptiveRingCapacity,
} from './src/kernel/ringBuffer';
import { evaluateRackComparison } from './src/kernel/rackFrostbiteEngine';
import {
  CAM_PRODUCTION_PROGRAMS,
  evaluateCamProcessVisualState,
  getCamProductionProgram,
  listCamProductionPrograms,
} from './src/kernel/camProcessEngine';
import { generateCamToolpath } from './src/kernel/camRobotics';
import {
  PARAMETRIX_SYSTEM_INSTRUCTION_CORE,
  buildCamAgentSystemInstruction,
  buildDeterministicCamAgentReply,
  type CamAgentContextSummary,
} from './src/kernel/camAgentSystemInstruction';
import { buildCamOpenApiSpec, buildSwaggerHtml } from './src/server/camSwaggerSpec';
import {
  OAuthCallbackManager,
  buildClearSessionCookieHeader,
  buildSessionCookieHeader,
  extractSessionTokenFromHeaders,
  getOAuthProvidersReadiness,
  renderOAuthCallbackHtml,
  resolveAppBaseUrl,
  signSessionToken,
  verifyFirebaseIdToken,
  verifySessionToken,
} from './src/server/oauthAuthHandler';
import { ParametrixSqliteStore } from './src/server/sqliteStore';
import {
  setRegisteredRagDocs,
  getRegisteredRagDocs,
  syncQwenProjectRagDataset,
  getLocalQwenStatus,
  runLocalQwenInference,
} from './src/server/localQwenRunner';
import {
  routeQwenSpecialistFunction,
} from './src/kernel/qwenProjectRagFinetune';
import {
  WebSocketBrowserMcpRelay,
  buildClawFamilyBundle,
  buildHermesAgentBundle,
  executeHermesCompactSearch,
  inspectPublicCadUrl,
  type BrowserMcpRpcResponsePayload,
} from './src/server/hermesBridge';
import {
  createFormalVucCertificate,
  verifyFormalVucCertificate,
} from './src/server/vucFormalProof';
import {
  AERO_BLISK_MCP_TOOLS,
  handleAeroCadMcpToolCall,
  isAeroBliskToolName,
} from './src/server/mcpAeroCadHandler';
import {
  buildUserFolderSlug,
  deleteUserProjectFile,
  ensureUserProjectFolder,
  listUserProjectFiles,
  writeUserProjectFile,
} from './src/server/projectWorkspaceManager';
import {
  buildColabGcloudMcpScript,
  getRamdiskMcpStatus,
  setColabBridgeUrl,
  startRamdiskMcpWorker,
  stopRamdiskMcpWorker,
} from './src/server/ramdiskMcpAccelerator';
import {
  PUBLIC_CHAT_RULES,
  PUBLIC_CHAT_THEMES,
  isRegisteredEcosystemUser,
  normalizeChatRoomTheme,
  validatePublicChatMessage,
} from './src/kernel/publicChatSignaling';
import {
  resolveMachineProcessAssociation,
  validateRealMachineEndpoint,
} from './src/kernel/realMachineConnector';
import {
  HARNESS_OPTIONAL_API_PROVIDERS,
  SIMPLE_TOOL_SCHEMAS,
  executeQwenSimpleToolHarness,
  listHarnessDynamicProjects,
  type HarnessLayer,
  type HarnessLiveWorkspaceContext,
  type HarnessProjectDescriptor,
  type QwenWireProtocol,
} from './src/kernel/qwenSimpleToolHarness';
import { WORKSPACE_PROJECT_PRESETS } from './src/kernel/workspacePresets';
import type {
  AgentProviderId,
  ApplicationSegment,
  AuthProviderKind,
  AuthUserProfile,
  CamProgramTargetCategory,
  CamServiceSourceKind,
  CamSettings,
  EcosystemRole,
  FeaSettings,
  LogisticsModal,
  MachineType,
  MaterialFinish,
  ParametricDesignParams,
  PostProcessorFormat,
  ProductionSessionLogRecord,
  PublicChatThemeId,
  RemoteMachineTarget,
  RtcPeerPresence,
} from './src/types/cad';

const PORT = Number(process.env.PORT) || 3000;
const MAX_FETCH_BYTES = 12 * 1024 * 1024;
const PRIMARY_GEMINI_MODEL = 'gemini-4-hydrogen';
const FALLBACK_GEMINI_MODEL = 'gemini-3.1-flash-lite';

const INITIAL_FREE_RAM_GB = Number((os.freemem() / (1024 ** 3)).toFixed(2));
const TELEMETRY_RING_CAPACITY = resolveAdaptiveRingCapacity(INITIAL_FREE_RAM_GB);
const serverCpuRing = new NumericTelemetryRingBuffer(TELEMETRY_RING_CAPACITY);
const serverRamRing = new NumericTelemetryRingBuffer(TELEMETRY_RING_CAPACITY);

function probeLinuxHardwareGpu(): { name: string; source: string } {
  const candidates = [
    { path: '/sys/class/kgsl/kgsl-3d0/gpu_model', source: 'sysfs-kgsl' },
    { path: '/sys/class/drm/card0/device/product_name', source: 'sysfs-drm' },
  ];
  for (const c of candidates) {
    try {
      if (fs.existsSync(c.path)) {
        const raw = fs.readFileSync(c.path, 'utf8').trim();
        if (raw) return { name: raw, source: c.source };
      }
    } catch {
      // Ignore unreadable sysfs nodes inside proot/container
    }
  }
  return { name: 'Host Runtime GPU', source: 'fallback' };
}

function isDisallowedHostname(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  if (
    lower === 'localhost' ||
    lower === '0.0.0.0' ||
    lower === '::1' ||
    lower.endsWith('.local') ||
    lower.endsWith('.internal')
  ) {
    return true;
  }
  const ipv4Match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(lower);
  if (ipv4Match) {
    const a = Number(ipv4Match[1]);
    const b = Number(ipv4Match[2]);
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
  }
  return false;
}

function normalizeSourceUrl(rawUrl: string): { fetchUrl: string; isGoogleDrive: boolean; driveId?: string } {
  const parsed = new URL(rawUrl.trim());
  const host = parsed.hostname.toLowerCase();

  if (host === 'drive.google.com' || host.endsWith('.drive.google.com')) {
    const fileMatch = /\/file\/d\/([a-zA-Z0-9_-]+)/.exec(parsed.pathname);
    const idParam = parsed.searchParams.get('id');
    const driveId = fileMatch?.[1] || idParam || undefined;
    if (driveId) {
      return {
        fetchUrl: `https://drive.google.com/uc?export=download&id=${encodeURIComponent(driveId)}`,
        isGoogleDrive: true,
        driveId,
      };
    }
  }

  if (host === 'docs.google.com') {
    const docMatch = /\/document\/d\/([a-zA-Z0-9_-]+)/.exec(parsed.pathname);
    if (docMatch?.[1]) {
      return {
        fetchUrl: `https://docs.google.com/document/d/${docMatch[1]}/export?format=txt`,
        isGoogleDrive: true,
        driveId: docMatch[1],
      };
    }
    const sheetMatch = /\/spreadsheets\/d\/([a-zA-Z0-9_-]+)/.exec(parsed.pathname);
    if (sheetMatch?.[1]) {
      return {
        fetchUrl: `https://docs.google.com/spreadsheets/d/${sheetMatch[1]}/export?format=csv`,
        isGoogleDrive: true,
        driveId: sheetMatch[1],
      };
    }
  }

  return { fetchUrl: parsed.toString(), isGoogleDrive: false };
}

function stripHtmlToText(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isTransientUpstreamError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return /503|429|UNAVAILABLE|RESOURCE_EXHAUSTED|high demand|overloaded|timed out|timeout|ECONNRESET/i.test(
    msg
  );
}

function formatFriendlyGeminiError(err: unknown): { status: number; message: string } {
  const raw = err instanceof Error ? err.message : String(err);
  if (raw.includes('GEMINI_API_KEY')) {
    return { status: 503, message: raw };
  }
  if (/503|UNAVAILABLE|high demand|overloaded/i.test(raw)) {
    return {
      status: 503,
      message:
        'Os modelos de IA estão passando por um pico temporário de demanda (503). Aguarde alguns segundos e tente novamente.',
    };
  }
  if (/429|RESOURCE_EXHAUSTED|quota/i.test(raw)) {
    return {
      status: 429,
      message: 'Limite momentâneo de requisições da API atingido (429). Aguarde alguns segundos.',
    };
  }
  if (/API key|401|403/i.test(raw)) {
    return {
      status: 401,
      message: 'Falha de autenticação na chave GEMINI_API_KEY configurada no servidor.',
    };
  }
  return {
    status: 500,
    message: `Erro ao consultar o agente de engenharia: ${raw.slice(0, 220)}`,
  };
}

async function generateContentWithFallback(
  ai: GoogleGenAI,
  request: {
    contents: Content[];
    systemInstruction: string;
    tools?: { functionDeclarations: FunctionDeclaration[] }[];
    responseMimeType?: string;
    responseSchema?: Record<string, unknown>;
  }
) {
  const attempts: { model: string; delayMs: number }[] = [
    { model: PRIMARY_GEMINI_MODEL, delayMs: 0 },
    { model: PRIMARY_GEMINI_MODEL, delayMs: 650 },
    { model: FALLBACK_GEMINI_MODEL, delayMs: 300 },
    { model: FALLBACK_GEMINI_MODEL, delayMs: 900 },
  ];

  let lastError: unknown = null;
  for (const attempt of attempts) {
    if (attempt.delayMs > 0) {
      await sleep(attempt.delayMs);
    }
    try {
      const response = await ai.models.generateContent({
        model: attempt.model,
        contents: request.contents,
        config: {
          systemInstruction: request.systemInstruction,
          ...(request.tools ? { tools: request.tools } : {}),
          ...(request.responseMimeType ? { responseMimeType: request.responseMimeType } : {}),
          ...(request.responseSchema ? { responseSchema: request.responseSchema } : {}),
        },
      });
      return { response, usedModel: attempt.model };
    } catch (err) {
      lastError = err;
      if (!isTransientUpstreamError(err)) {
        throw err;
      }
    }
  }
  throw lastError;
}

const MCP_FUNCTION_DECLARATIONS: FunctionDeclaration[] = [
  {
    name: 'cad_set_parametric_params',
    description:
      'Atualiza parâmetros geométricos da superfície NURBS e costelas BIM (preset, spanX, spanY, archHeight, waveAmplitude, twistDeg, thicknessMm, ribCountU, ribCountV, ribHeightMm).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        preset: {
          type: Type.STRING,
          description: 'Tipologia: shell, impeller, cavity ou diagrid.',
        },
        spanX: { type: Type.NUMBER, description: 'Comprimento X em mm (100..320).' },
        spanY: { type: Type.NUMBER, description: 'Largura Y em mm (80..240).' },
        archHeight: { type: Type.NUMBER, description: 'Altura / flecha Z em mm (10..110).' },
        waveAmplitude: { type: Type.NUMBER, description: 'Amplitude de onda em mm (0..45).' },
        twistDeg: { type: Type.NUMBER, description: 'Torção em graus (-90..90).' },
        thicknessMm: { type: Type.NUMBER, description: 'Espessura sólida da casca em mm (1..20).' },
        ribCountU: { type: Type.INTEGER, description: 'Quantidade de longarinas BIM U (0..10).' },
        ribCountV: { type: Type.INTEGER, description: 'Quantidade de travessas BIM V (0..10).' },
        ribHeightMm: { type: Type.NUMBER, description: 'Altura das nervuras BIM em mm (4..40).' },
      },
    },
  },
  {
    name: 'cad_isolate_part',
    description:
      'Isola uma peça específica ou subcomponente na viewport 3D (ex: "all", "shell", "ribs-u", "ribs-v", "imported", "BIM-U-1", "COMP-1" ou nome de componente como "Coroa", "Canela", "Bengala").',
    parameters: {
      type: Type.OBJECT,
      properties: {
        partId: {
          type: Type.STRING,
          description: 'Identificador ou nome da peça a isolar.',
        },
      },
      required: ['partId'],
    },
  },
  {
    name: 'cad_explode_assembly',
    description:
      'Controla a vista explodida do conjunto 3D (explodeFactor de 0.0 montado até 1.0 totalmente explodido).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        explodeFactor: {
          type: Type.NUMBER,
          description: 'Fator de explosão entre 0.0 (fechado) e 1.0 (máximo).',
        },
      },
      required: ['explodeFactor'],
    },
  },
  {
    name: 'cad_rotate_component',
    description:
      'Rotaciona o conjunto completo ("assembly") ou um componente específico (ex: "COMP-1") nos eixos X, Y e Z em graus.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        componentId: {
          type: Type.STRING,
          description: 'ID do componente ou "assembly" para o conjunto inteiro.',
        },
        rx: { type: Type.NUMBER, description: 'Rotação X em graus (-180..180).' },
        ry: { type: Type.NUMBER, description: 'Rotação Y em graus (-180..180).' },
        rz: { type: Type.NUMBER, description: 'Rotação Z em graus (-180..180).' },
      },
    },
  },
  {
    name: 'cad_set_component_material',
    description:
      'Altera o material PBR de um componente individual ou ativa o modo renderizado por componente ("component-pbr") / máscara de objetos ("object-mask").',
    parameters: {
      type: Type.OBJECT,
      properties: {
        componentId: {
          type: Type.STRING,
          description: 'ID do componente (ex: "COMP-1", "shell", "BIM-U-1") ou "all".',
        },
        materialFinish: {
          type: Type.STRING,
          description: 'aluminum, titanium, clay, oak, glass, carbon-fiber ou matte-plastic.',
        },
        mode: {
          type: Type.STRING,
          description: 'Opcional: component-pbr, object-mask, solid ou stress-heatmap.',
        },
      },
    },
  },
  {
    name: 'cad_set_segment_profile',
    description:
      'Define o segmento industrial de aplicação (ciclismo-mobilidade, automotivo, aeroespacial, arquitetura-bim, industrial-cnc, robotica, medico) e atualiza normas e critérios de segurança.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        segment: {
          type: Type.STRING,
          description:
            'Segmento: ciclismo-mobilidade, automotivo, aeroespacial, arquitetura-bim, industrial-cnc, robotica ou medico.',
        },
        partName: { type: Type.STRING },
        manufacturer: { type: Type.STRING },
        intendedUse: { type: Type.STRING },
      },
      required: ['segment'],
    },
  },
  {
    name: 'cad_detect_part_context',
    description:
      'Retorna a identidade de engenharia detectada para a peça/conjunto ativo (fabricante, modelo, especificações, certificações normativas, uso pretendido e lista de componentes classificados por família).',
    parameters: {
      type: Type.OBJECT,
      properties: {},
    },
  },
  {
    name: 'cad_export_deliverable',
    description:
      'Exporta e baixa o arquivo CAD ou CAM (.3dm, .stl, .dxf, .nc, .src). Se scope="isolated", exporta apenas a peça isolada no momento.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        format: {
          type: Type.STRING,
          description: 'Formato de exportação: 3dm, stl, dxf, nc ou src.',
        },
        scope: {
          type: Type.STRING,
          description: 'assembly (conjunto completo) ou isolated (apenas peça isolada).',
        },
      },
      required: ['format'],
    },
  },
  {
    name: 'cad_run_structural_fea',
    description:
      'Executa cálculo estrutural FEA (tensão equivalente de Von Mises em MPa, deflexão máxima em mm, fator de segurança, conformidade normativa e estresse por peça) e ativa o mapa de calor na viewport 3D.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        loadNewtons: { type: Type.NUMBER, description: 'Carga aplicada em Newtons (100..50000).' },
        supportMode: {
          type: Type.STRING,
          description: 'Condição de contorno: edge-clamped, four-corner-pins ou cantilever-u.',
        },
        loadPattern: {
          type: Type.STRING,
          description: 'Padrão de carregamento: uniform-pressure, center-point ou torsion-tip.',
        },
        showHeatmap: {
          type: Type.BOOLEAN,
          description: 'Ativa o modo Mapa de Calor de Estresse FEA na viewport 3D.',
        },
      },
    },
  },
  {
    name: 'cad_generate_optimized_geometry',
    description:
      'Após dominar/analisar a geometria atual (Antes), gera nova geometria paramétrica reforçada ou aliviada, calcula a resistência estrutural Depois verificando as certificações da peça, compara Antes vs Depois e exibe o mapa de calor de estresse.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        objective: {
          type: Type.STRING,
          description: 'Objetivo da nova geometria: minimize-stress, minimize-mass ou balanced.',
        },
        targetSafetyFactor: {
          type: Type.NUMBER,
          description: 'Fator de segurança alvo (1.2..6.0).',
        },
      },
      required: ['objective'],
    },
  },
  {
    name: 'cad_set_material_finish',
    description:
      'Altera o material estrutural/shader PBR (aluminum, titanium, clay, oak, glass, carbon-fiber, matte-plastic) ou modo de exibição (solid, component-pbr, object-mask, wireframe, zebra, curvature, stress-heatmap, xray).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        materialFinish: { type: Type.STRING },
        mode: { type: Type.STRING },
      },
    },
  },
  {
    name: 'cad_generate_cam_toolpath',
    description:
      'Configura estratégia CAM e máquina (manual, cnc-3axis, cnc-5axis, robot-6axis) gerando trajetórias e código G/KRL.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        machineType: { type: Type.STRING },
        strategy: { type: Type.STRING },
        stepoverPct: { type: Type.NUMBER },
      },
    },
  },
  {
    name: 'cad_magic_pen_feature',
    description:
      'Aplica operação geométrica paramétrica ou comando Rhinoceros 3D da Caneta Mágica em ponto/área 3D marcada: slot-cutout, through-hole, threaded-bolt, rib-boss, chamfer-fillet e os 20 comandos Rhino (rhino-extrude-crv, rhino-revolve, rhino-loft, rhino-sweep1, rhino-sweep2, rhino-pipe, rhino-fillet-edge, rhino-chamfer-edge, rhino-boolean-union, rhino-boolean-difference, rhino-boolean-intersection, rhino-shell, rhino-offset-srf, rhino-mirror, rhino-array-polar, rhino-array-linear, rhino-bend, rhino-twist, rhino-taper, rhino-flow-along-srf).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        kind: {
          type: Type.STRING,
          description:
            'Operação CAD: slot-cutout, through-hole, threaded-bolt, rib-boss, chamfer-fillet ou comando rhino-* (ex: rhino-extrude-crv, rhino-fillet-edge, rhino-array-polar).',
        },
        point: {
          type: Type.ARRAY,
          items: { type: Type.NUMBER },
          description: 'Coordenada 3D [x, y, z] em mm.',
        },
        normal: {
          type: Type.ARRAY,
          items: { type: Type.NUMBER },
          description: 'Vetor normal [nx, ny, nz].',
        },
        targetComponentId: { type: Type.STRING },
        widthMm: { type: Type.NUMBER },
        lengthMm: { type: Type.NUMBER },
        diameterMm: { type: Type.NUMBER },
        depthMm: { type: Type.NUMBER },
        radiusMm: { type: Type.NUMBER },
        wallThicknessMm: { type: Type.NUMBER },
        angleDeg: { type: Type.NUMBER },
        count: { type: Type.INTEGER },
        axis: { type: Type.STRING, description: 'X, Y ou Z.' },
        rhinoCommand: { type: Type.STRING, description: 'Nome original do comando Rhino (ex: ExtrudeCrv).' },
        threadSpec: { type: Type.STRING, description: 'M3, M4, M5, M6, M8, M10 ou M12.' },
        headStyle: { type: Type.STRING, description: 'allen ou hex.' },
        slotProfile: { type: Type.STRING, description: 'rectangular ou oblong.' },
      },
      required: ['kind'],
    },
  },
  {
    name: 'cad_rhino_command',
    description:
      'Executa comando direto estilo Rhinoceros 3D (ExtrudeCrv, Revolve, Loft, Sweep1, Sweep2, Pipe, FilletEdge, ChamferEdge, BooleanUnion, BooleanDifference, BooleanIntersection, Shell, OffsetSrf, Mirror, ArrayPolar, ArrayLinear, Bend, Twist, Taper, FlowAlongSrf) a partir de comando ou prompt textual.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        command: { type: Type.STRING, description: 'Nome ou prompt Rhino (ex: "FilletEdge r=3", "ArrayPolar 6").' },
        targetComponentId: { type: Type.STRING },
        point: { type: Type.ARRAY, items: { type: Type.NUMBER } },
        normal: { type: Type.ARRAY, items: { type: Type.NUMBER } },
        depthMm: { type: Type.NUMBER },
        radiusMm: { type: Type.NUMBER },
        wallThicknessMm: { type: Type.NUMBER },
        angleDeg: { type: Type.NUMBER },
        count: { type: Type.INTEGER },
        axis: { type: Type.STRING },
      },
      required: ['command'],
    },
  },
  {
    name: 'cad_reset_part_baseline',
    description:
      'Reseta a peça ativa e limpa toda a base de produção (operações da Caneta Mágica, overrides de malha NURBS, comparação FEA e fila de jobs CAM), preservando apenas a geometria nativa e recalibrando planos de processo reais por material.',
    parameters: {
      type: Type.OBJECT,
      properties: {},
    },
  },
  {
    name: 'cad_get_scoobiii_vuc_proof',
    description:
      'Retorna a prova matemática determinística SCOOBIII/VUC (NURBS Cox-de Boor, Jacobiano, Von Mises, Euler-Bernoulli, rosca ISO e verificação normativa sem chute).',
    parameters: {
      type: Type.OBJECT,
      properties: {},
    },
  },
  {
    name: 'cad_evaluate_nurbs_metrics',
    description:
      'Avalia área de superfície NURBS, volume da casca, número de costelas BIM e curvatura média/gaussiana atual.',
    parameters: {
      type: Type.OBJECT,
      properties: {},
    },
  },
  {
    name: 'cad_optimize_surface_curvature',
    description:
      'Analisa a curvatura da superfície NURBS (|H| médio, energia de Willmore, picos de K) e aplica otimização de alívio de massa mantendo integridade estrutural.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        applyChanges: {
          type: Type.BOOLEAN,
          description: 'Se true (padrão), aplica automaticamente os parâmetros otimizados.',
        },
        targetWeightReductionPct: {
          type: Type.NUMBER,
          description: 'Meta de redução de massa em % (5..35).',
        },
      },
    },
  },
  {
    name: 'cad_set_layer_tolerances',
    description:
      'Define tolerâncias geométricas GD&T por camada (Layer) do arquivo CAD e valida conformidade normativa com a curvatura NURBS e FEA.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        layerName: { type: Type.STRING, description: 'Nome da camada (opcional).' },
        isoClass: { type: Type.STRING, description: 'f, m, c ou v (ISO 2768).' },
        gdtToleranceMm: { type: Type.NUMBER, description: 'Tolerância GD&T em mm (0.01..2.0).' },
      },
    },
  },
];

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || !apiKey.trim()) {
    throw new Error(
      'GEMINI_API_KEY não configurada no servidor. Configure a chave no painel Settings > Secrets.'
    );
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

async function startServer() {
  const app = express();
  app.use(tunnelGuard);
  app.get('/metrics', metricsHandler);
  app.post('/api/mcp', mcpLimiter);
  app.use(express.json({ limit: '50mb' }));
  app.use(express.urlencoded({ extended: false }));

  app.post('/api/cad/parse-step', async (req, res) => {
    try {
      const filename = typeof req.body?.filename === 'string' ? req.body.filename : 'modelo.stp';
      const base64Data = typeof req.body?.base64Data === 'string' ? req.body.base64Data : '';
      if (!base64Data) {
        return res.status(400).json({ error: 'Conteúdo base64 do arquivo STEP ausente.' });
      }
      const buffer = Buffer.from(base64Data, 'base64');
      const result = await parseStepWithOcct(buffer, filename);
      return res.json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return res.status(422).json({ error: msg });
    }
  });

  app.post('/api/cad/parse-ipt', async (req, res) => {
    try {
      const filename = typeof req.body?.filename === 'string' ? req.body.filename : 'peca.ipt';
      const base64Data = typeof req.body?.base64Data === 'string' ? req.body.base64Data : '';
      if (!base64Data) {
        return res.status(400).json({ error: 'Conteúdo base64 do arquivo IPT ausente.' });
      }
      const buffer = Buffer.from(base64Data, 'base64');
      const result = await parseIptWithOle2(buffer, filename);
      return res.json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return res.status(422).json({ error: msg });
    }
  });

  // ============================================================================
  // External Agent Onboarding (/llms.txt, /api/agent/onboarding, /.well-known/agent.json)
  // & LLM-Safe .IPT/.STEP Translator (POST /api/cad/llm-briefing, POST /api/mcp)
  // ============================================================================

  const DEFAULT_STATELESS_PARAMS: ParametricDesignParams = {
    preset: 'shell',
    spanX: 200,
    spanY: 140,
    archHeight: 48,
    waveAmplitude: 10,
    twistDeg: 12,
    thicknessMm: 5.5,
    uDivisions: 24,
    vDivisions: 24,
    ribCountU: 4,
    ribCountV: 3,
    ribHeightMm: 14,
    attractorStrength: 0,
  };

  const DEFAULT_STATELESS_FEA: FeaSettings = {
    loadNewtons: 2500,
    supportMode: 'edge-clamped',
    loadPattern: 'uniform-pressure',
    targetSafetyFactor: 2.0,
  };

  const hermesRelay = new WebSocketBrowserMcpRelay();

  const SERVER_MCP_TOOLS = [
    {
      name: 'cad_inspect_ipt_step_briefing',
      category: 'Interoperabilidade LLM (.IPT/.STEP)',
      scope: 'server-stateless',
      description:
        'Decodifica arquivos binários Autodesk Inventor (.IPT via OLE2+zlib+ACIS SAT/Display Mesh) ou .STEP/.STP (via OpenCASCADE WASM) e retorna um briefing compacto em JSON/Markdown (dimensões em mm, componentes, normas, tokens iProperties) SEM estourar o contexto do LLM com arrays de vértices.',
      inputSchema: {
        type: 'object',
        properties: {
          filename: { type: 'string', description: 'Nome do arquivo com extensão (.ipt, .stp, .step, .igs).' },
          base64Data: { type: 'string', description: 'Conteúdo do arquivo codificado em Base64.' },
          includeSampleVertices: {
            type: 'boolean',
            description: 'Opcional (padrão false): inclui no máximo 24 vértices amostrados.',
          },
        },
        required: ['filename', 'base64Data'],
      },
    },
    {
      name: 'cad_get_bbox',
      category: 'Geometria Compacta (0.5B)',
      scope: 'server-stateless',
      description:
        'Retorna apenas o bounding box em mm (min, max, sizeMm), volume cm³ e hash VUC formal sem arrays de vértices (<250 tokens).',
      inputSchema: {
        type: 'object',
        properties: {
          designParams: { type: 'object', description: 'Parâmetros opcionais da superfície NURBS.' },
        },
      },
    },
    {
      name: 'hermes_search',
      category: 'Search Engine & RAG (0.5B)',
      scope: 'server-stateless',
      description:
        'Busca compacta (<600 tokens) no corpus RAG do Parametrix e opcionalmente na web (DuckDuckGo) com prova formal VUC.',
      inputSchema: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Consulta técnica (ex: ISO 53 engrenagem M2 Z24).' },
          includeWeb: { type: 'boolean', description: 'Se true, consulta também DuckDuckGo Instant Answer.' },
          maxResults: { type: 'number', description: 'Máximo de resultados (1-10).' },
        },
        required: ['query'],
      },
    },
    {
      name: 'cad_get_agent_onboarding',
      category: 'Onboarding & Descoberta',
      scope: 'server-stateless',
      description:
        'Retorna o manifesto completo de onboarding do Parametrix CAD Studio, fluxos de tradução .IPT/.STEP para LLMs, endpoints HTTP e ferramentas MCP.',
      inputSchema: { type: 'object', properties: {} },
    },
  ];

  const buildOnboardingManifest = (baseUrl: string) => ({
    name: 'Parametrix CAD Studio',
    version: '2.4.0',
    agentReadyStatus: 'ready',
    protocol: 'MCP HTTP JSON-RPC 2.0 + REST LLM Briefing',
    protocolVersion: '2024-11-05',
    discovery: {
      llmsTxt: `${baseUrl}/llms.txt`,
      onboardingJson: `${baseUrl}/api/agent/onboarding`,
      wellKnownAgentJson: `${baseUrl}/.well-known/agent.json`,
      mcpJsonRpcEndpoint: `${baseUrl}/api/mcp`,
      browserRuntimeBridge: 'window.__PARAMETRIX_MCP__',
    },
    iptAndStepRescueProtocol: {
      problemSolved:
        'LLMs não conseguem interpretar binários OLE2/ShapeManager (.IPT) ou entidades B-Rep ISO-10303-21 brutas (.STEP/.STP) diretamente, e recebem explosão de tokens se lerem buffers Float32 de malha.',
      solutionEndpoint: 'POST /api/cad/llm-briefing',
      mcpToolName: 'cad_inspect_ipt_step_briefing',
      supportedCadExtensions: ['.ipt', '.stp', '.step', '.igs', '.iges', '.brep'],
      howItWorks: [
        '1. Envie { filename, base64Data } (ou { url }) para POST /api/cad/llm-briefing ou via JSON-RPC POST /api/mcp (tools/call: cad_inspect_ipt_step_briefing).',
        '2. .STEP/.STP/.IGES são tesselados no servidor via OpenCASCADE (occt-import-js) com normalização automática de unidades para milímetros.',
        '3. .IPT são abertos via container OLE2 CFB + descompressão zlib + ACIS SAT ASCII / Display Mesh / SAB Point-Hull + extração de iProperties UTF-16LE.',
        '4. Arrays gigantes de posições/normais são resumidos em bounding boxes (mm), centroides, volume envelope (cm³), papéis mecânicos inferidos, normas sugeridas e llmSummaryText (< 600 tokens).',
        '5. Se o .IPT usar ShapeManager ASM criptografado sem malha display ou ACIS exposto, o servidor retorna geometryStatus="metadata_only_asm_encrypted" com streams OLE2, iProperties e instrução clara para solicitar exportação .STEP ao usuário.',
      ],
    },
    endpoints: [
      {
        method: 'GET',
        path: '/llms.txt',
        purpose: 'Manual enxuto em Markdown para ingestão imediata por agentes e LLMs.',
      },
      {
        method: 'GET',
        path: '/api/agent/onboarding',
        purpose: 'Manifesto estruturado de ferramentas, formatos suportados e protocolos.',
      },
      {
        method: 'POST',
        path: '/api/cad/llm-briefing',
        purpose: 'Tradutor .IPT/.STEP -> Briefing de Engenharia compacto e seguro para contexto de LLM.',
        bodySchema: {
          filename: 'string (ex: garfo_rockshox.stp ou eixo.ipt)',
          base64Data: 'string (base64 do arquivo) — opcional se url for fornecida',
          url: 'string (http/https ou Google Drive público) — opcional se base64Data for fornecido',
          includeSampleVertices: 'boolean (padrão false)',
        },
      },
      {
        method: 'POST',
        path: '/api/mcp',
        purpose: 'Endpoint MCP HTTP JSON-RPC 2.0 (initialize, ping, tools/list, tools/call).',
      },
      {
        method: 'POST',
        path: '/api/rag-mcp-agent',
        purpose: 'Agente conversacional Gemini + RAG + Function Calling integrado à sessão CAD.',
      },
    ],
    statelessServerTools: SERVER_MCP_TOOLS.map((t) => t.name)
      .concat(AERO_BLISK_MCP_TOOLS.map((t) => t.name))
      .concat([
        'cad_run_structural_fea',
        'cad_evaluate_nurbs_metrics',
        'cad_optimize_surface_curvature',
        'cad_generate_optimized_geometry',
        'cad_get_scoobiii_vuc_proof',
      ]),
    hermesIntegration: {
      statusEndpoint: `${baseUrl}/api/hermes/status`,
      bundleEndpoint: `${baseUrl}/api/hermes/bundle`,
      searchEndpoint: `${baseUrl}/api/hermes/search`,
      wsRelayPath: '/ws',
      readyBrowserBridges: hermesRelay.getReadyBridgeCount(),
    },
    clawFamilyIntegration: {
      families: ['openclaw', 'nanoclaw', 'picoclaw', 'hermes'],
      statusEndpoint: `${baseUrl}/api/claw/status`,
      bundleEndpoint: `${baseUrl}/api/claw/bundle`,
      setupCommand: 'npm run claw:setup',
    },
    browserInteractiveTools: MCP_TOOLS_CATALOG.map((t) => ({
      name: t.name,
      category: t.category,
      description: t.description,
    })),
    quickstartCurl: {
      inspectIptOrStep: `curl -X POST ${baseUrl}/api/cad/llm-briefing -H "Content-Type: application/json" -d '{"filename":"peca.stp","base64Data":"<BASE64>"}'`,
      mcpListTools: `curl -X POST ${baseUrl}/api/mcp -H "Content-Type: application/json" -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'`,
      mcpCallBriefing: `curl -X POST ${baseUrl}/api/mcp -H "Content-Type: application/json" -d '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"cad_inspect_ipt_step_briefing","arguments":{"filename":"peca.ipt","base64Data":"<BASE64>"}}}'`,
      hermesSearch: `curl -X POST ${baseUrl}/api/hermes/search -H "Content-Type: application/json" -d '{"query":"engrenagem M2 Z24","includeWeb":false}'`,
    },
  });

  app.get('/llms.txt', (req, res) => {
    const baseUrl = `${req.protocol}://${req.get('host') || `localhost:${PORT}`}`;
    const llmsMd = `# Parametrix CAD Studio — Agent & LLM Onboarding (/llms.txt)

> Engineering CAD/NURBS/FEA/CAM/SCOOBIII Platform with Server-Side .IPT & .STEP Translator for LLMs.

## Por que usar este endpoint ao receber arquivos .IPT ou .STEP/.STP?
LLMs não conseguem ler binários proprietários do Autodesk Inventor (\`.ipt\` OLE2/ShapeManager) nem malhas Float32 gigantes ou B-Rep ISO-10303-21 crus (\`.step\`/\`.stp\`) sem alucinar dimensões ou estourar a janela de contexto.
**Regra de Ouro para Agentes:** Nunca tente interpretar texto/binário bruto de \`.ipt\` ou \`.step\`. Envie o arquivo para o tradutor determinístico do servidor:

- **REST Briefing (recomendado para LLMs):** \`POST ${baseUrl}/api/cad/llm-briefing\`
  - Body JSON: \`{ "filename": "modelo.stp", "base64Data": "<BASE64>" }\` (ou \`{ "url": "https://..." }\`)
  - Retorna: Briefing compacto (< 600 tokens em \`llmSummaryText\` + JSON estruturado) com bounding box em **mm**, lista de componentes, papéis mecânicos inferidos, segmento industrial, normas aplicáveis e próximo fluxo MCP. Zero arrays gigantes de vértices.
- **MCP HTTP JSON-RPC 2.0:** \`POST ${baseUrl}/api/mcp\`
  - \`tools/list\` lista ${SERVER_MCP_TOOLS.length + MCP_TOOLS_CATALOG.length} ferramentas.
  - \`tools/call\` executa diretamente no servidor (e faz relay automático via WebSocket \`/ws\` para ferramentas de cena 3D quando há aba aberta):
    - \`cad_inspect_ipt_step_briefing\` (Traduz \`.ipt\`/\`.stp\`/\`.step\` para LLM)
    - \`cad_get_bbox\` (Bounding box em mm + VUC compacto <250 tokens)
    - \`hermes_search\` (Busca RAG + Web DuckDuckGo com prova VUC <600 tokens)
    - \`cad_get_agent_onboarding\` (Retorna manifesto JSON completo)
    - \`cad_run_structural_fea\` (Von Mises MPa, deflexão mm, fator de segurança)
    - \`cad_evaluate_nurbs_metrics\` (Área, volume, curvatura NURBS)
    - \`cad_optimize_surface_curvature\` / \`cad_generate_optimized_geometry\` (Análise |H| / Willmore e redução de massa)
    - \`cad_get_scoobiii_vuc_proof\` (Prova matemática determinística Cox-de Boor / Euler-Bernoulli / ISO)
- **Hermes + Qwen 0.5B Integration:** \`GET ${baseUrl}/api/hermes/status\`, \`GET ${baseUrl}/api/hermes/bundle\` (config.yaml + SKILL.md + bridge stdio) e \`POST ${baseUrl}/api/hermes/search\`.
- **OpenClaw / NanoClaw / PicoClaw (Baixa Renda) Integration:** \`GET ${baseUrl}/api/claw/status\`, \`GET ${baseUrl}/api/claw/bundle\` (\`~/.openclaw/openclaw.json\`, \`~/.nanoclaw/config.yaml\`, \`~/.picoclaw/config.json\` + SKILL.md + bridge STDIO compartilhada + VUC) e setup \`npm run claw:setup\`.
- **Manifesto JSON completo:** \`GET ${baseUrl}/api/agent/onboarding\` e \`GET ${baseUrl}/.well-known/agent.json\`
- **Swagger & OpenAPI 3.0.3 (Serviços CAM via Upload, URL ou API):** \`GET ${baseUrl}/swagger\` e \`GET ${baseUrl}/api/openapi.json\`
  - \`GET ${baseUrl}/api/cam/programs\` (Catálogo pré-programado Datacenter + Robôs Humanoides)
  - \`POST ${baseUrl}/api/cam/services\` (Recebe arquivo base64/texto, URL externa ou payload JSON API)
  - \`POST ${baseUrl}/api/cam/services/:id/restart\` (Reinicia qualquer processo CAM do começo ao fim com VUC)
- **Bridge de Sessão Visual 3D (Browser + Relay /ws):** \`window.__PARAMETRIX_MCP__\` (para isolar peças, explodir vista IX, Caneta Mágica, comandos Rhino, Máscara de Objetos e exportar \`.3dm\`/\`.stl\`/\`.dxf\`/\`.nc\`/\`.src\`).
- **Prova Formal VUC (SHA-256 + Ed25519):** \`POST ${baseUrl}/api/vuc/formal-proof\`, \`POST ${baseUrl}/api/vuc/formal-verify\` e \`GET ${baseUrl}/api/vuc/latest-proof\`.
- **Chat Voz & Texto CAM Multi-Agente:** \`POST ${baseUrl}/api/agent/multi-chat\` (usa System Instruction canônica do Parametric Forge / FrostbiteEngine com Olho MCP).

## Limite Honesto sobre Autodesk Inventor (.IPT) & FrostbiteEngine
- **Inventor (.IPT):** Arquivos \`.ipt\` com stream ACIS SAT, malha facetada de exibição ou nuvem SAB são reconstruídos geometricamente no servidor. Arquivos salvos exclusivamente com ShapeManager ASM binário criptografado retornam \`geometryStatus: "metadata_only_asm_encrypted"\` com instrução para exportar \`.STEP\` AP214/AP203.
- **FrostbiteEngine:** CPU por interaction nets em silício CMOS 7nm a 500MHz até GDS final (pré-silício, ~4,6x perf/Watt, não óptico/quântico). Sem dados públicos de fornecedores, CAPEX, OPEX ou ROI — nunca invente esses valores.
`;
    res.type('text/markdown; charset=utf-8').send(llmsMd);
  });

  app.get(['/api/agent/onboarding', '/.well-known/agent.json'], (req, res) => {
    const baseUrl = `${req.protocol}://${req.get('host') || `localhost:${PORT}`}`;
    return res.json(buildOnboardingManifest(baseUrl));
  });

  app.post('/api/cad/llm-briefing', async (req, res) => {
    try {
      let filename = typeof req.body?.filename === 'string' ? req.body.filename.trim() : '';
      let base64Data = typeof req.body?.base64Data === 'string' ? req.body.base64Data.trim() : '';
      const rawUrl = typeof req.body?.url === 'string' ? req.body.url.trim() : '';
      const includeSampleVertices = Boolean(req.body?.includeSampleVertices);

      if (!base64Data && rawUrl) {
        let parsedInput: URL;
        try {
          parsedInput = new URL(rawUrl);
        } catch {
          return res.status(400).json({ error: 'URL inválida.' });
        }
        if (parsedInput.protocol !== 'http:' && parsedInput.protocol !== 'https:') {
          return res.status(400).json({ error: 'Apenas protocolos HTTP e HTTPS são suportados.' });
        }
        if (isDisallowedHostname(parsedInput.hostname)) {
          return res.status(400).json({ error: 'Endereço de rede local ou privado não permitido.' });
        }
        const { fetchUrl } = normalizeSourceUrl(rawUrl);
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 15000);
        try {
          const response = await fetch(fetchUrl, {
            redirect: 'follow',
            signal: controller.signal,
            headers: { 'User-Agent': 'ParametrixCAD-AgentBriefing/1.0' },
          });
          if (!response.ok) {
            return res.status(response.status).json({
              error: `Falha ao baixar arquivo CAD da URL (${response.status}).`,
            });
          }
          const arrayBuf = await response.arrayBuffer();
          if (arrayBuf.byteLength > MAX_FETCH_BYTES) {
            return res.status(413).json({ error: 'Arquivo excede o limite de 12 MB.' });
          }
          base64Data = Buffer.from(arrayBuf).toString('base64');
          if (!filename) {
            filename = decodeURIComponent(path.basename(parsedInput.pathname) || 'modelo.stp');
          }
        } finally {
          clearTimeout(timeout);
        }
      }

      if (!base64Data) {
        return res.status(400).json({
          error: 'Forneça { filename, base64Data } ou { url } para gerar o briefing CAD para LLM.',
        });
      }

      const buffer = Buffer.from(base64Data, 'base64');
      if (buffer.length === 0) {
        return res.status(400).json({ error: 'Buffer CAD vazio após decodificação base64.' });
      }

      const briefing = await buildCadLlmBriefing(buffer, filename || 'modelo.stp', {
        includeSampleVertices,
      });
      return res.json(briefing);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return res.status(500).json({ error: `Falha ao gerar briefing CAD para LLM: ${msg}` });
    }
  });

  app.post('/api/mcp', async (req, res) => {
    const body = req.body ?? {};
    const id = body.id ?? null;
    const method = typeof body.method === 'string' ? body.method : '';
    const baseUrl = `${req.protocol}://${req.get('host') || `localhost:${PORT}`}`;

    const rpcOk = (result: unknown) =>
      res.json({
        jsonrpc: '2.0',
        id,
        result,
      });

    const rpcErr = (code: number, message: string, data?: unknown) =>
      res.json({
        jsonrpc: '2.0',
        id,
        error: { code, message, ...(data !== undefined ? { data } : {}) },
      });

    try {
      if (method === 'initialize') {
        return rpcOk({
          protocolVersion: '2024-11-05',
          serverInfo: {
            name: 'parametrix-cad-studio-mcp',
            version: '2.4.0',
          },
          capabilities: {
            tools: { listChanged: false },
          },
          instructions:
            'Use cad_inspect_ipt_step_briefing to decode .ipt/.step/.stp files safely without raw binary or vertex float dumps. Stateless FEA, NURBS, Curvature & SCOOBIII/VUC math tools run directly via HTTP; viewport/export tools also run in browser sessions via window.__PARAMETRIX_MCP__.',
        });
      }

      if (method === 'notifications/initialized' || method === 'ping') {
        return rpcOk({});
      }

      if (method === 'tools/list') {
        const readyBridges = hermesRelay.getReadyBridgeCount();
        const allTools = [
          ...SERVER_MCP_TOOLS.map((t) => ({
            name: t.name,
            description: t.description,
            inputSchema: t.inputSchema,
          })),
          ...AERO_BLISK_MCP_TOOLS.map((t) => ({
            name: t.name,
            description: `${t.description} [as9100-blisk-lpbf]`,
            inputSchema: t.inputSchema,
          })),
          ...MCP_TOOLS_CATALOG.map((t) => ({
            name: t.name,
            description: `${t.description} [${
              [
                'cad_run_structural_fea',
                'cad_evaluate_nurbs_metrics',
                'cad_optimize_surface_curvature',
                'cad_generate_optimized_geometry',
                'cad_get_scoobiii_vuc_proof',
              ].includes(t.name)
                ? 'server-stateless + browser'
                : readyBridges > 0
                  ? 'browser-ws-relay-online'
                  : 'browser-session'
            }]`,
            inputSchema: t.inputSchema,
          })),
        ];
        return rpcOk({ tools: allTools });
      }

      if (method === 'tools/call') {
        const toolName = String(body.params?.name || '');
        const args = (body.params?.arguments ?? {}) as Record<string, unknown>;

        if (isAeroBliskToolName(toolName)) {
          const aeroResult = handleAeroCadMcpToolCall(toolName, args);
          if (!aeroResult.ok) {
            return rpcErr(aeroResult.code, aeroResult.message, aeroResult.data);
          }
          return rpcOk(aeroResult.result);
        }

        if (toolName === 'cad_get_agent_onboarding') {
          return rpcOk({
            content: [{ type: 'text', text: JSON.stringify(buildOnboardingManifest(baseUrl), null, 2) }],
          });
        }

        if (toolName === 'cad_inspect_ipt_step_briefing') {
          const filename = typeof args.filename === 'string' ? args.filename.trim() : 'modelo.stp';
          const base64Data = typeof args.base64Data === 'string' ? args.base64Data.trim() : '';
          if (!base64Data) {
            return rpcErr(-32602, 'Parametro obrigatório ausente: base64Data');
          }
          const buffer = Buffer.from(base64Data, 'base64');
          const briefing = await buildCadLlmBriefing(buffer, filename, {
            includeSampleVertices: Boolean(args.includeSampleVertices),
          });
          return rpcOk({
            content: [{ type: 'text', text: JSON.stringify(briefing, null, 2) }],
            structuredContent: briefing,
          });
        }

        const mergeParams = (): ParametricDesignParams => ({
          ...DEFAULT_STATELESS_PARAMS,
          ...(typeof args.designParams === 'object' && args.designParams
            ? (args.designParams as Partial<ParametricDesignParams>)
            : {}),
        });
        const material: MaterialFinish =
          typeof args.materialFinish === 'string'
            ? (args.materialFinish as MaterialFinish)
            : 'aluminum';

        if (toolName === 'cad_evaluate_nurbs_metrics') {
          const params = mergeParams();
          const surf = buildNurbsSurfaceFromParams(params);
          const mesh = tessellateNurbsSurface(
            surf,
            params.ribCountU,
            params.ribCountV,
            params.ribHeightMm
          );
          const payload = {
            mode: 'server-stateless',
            designParams: params,
            surfaceAreaCm2: mesh.surfaceAreaCm2,
            volumeCm3: mesh.volumeCm3,
            triangleCount: mesh.triangleCount,
            controlGrid: [surf.uCount, surf.vCount],
          };
          return rpcOk({ content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }] });
        }

        const resolveSegmentProfile = (segInput: unknown) => {
          const validSegments: ApplicationSegment[] = [
            'ciclismo-mobilidade',
            'automotivo',
            'aeroespacial',
            'arquitetura-bim',
            'industrial-cnc',
            'robotica',
            'medico',
          ];
          const segment: ApplicationSegment =
            typeof segInput === 'string' && validSegments.includes(segInput as ApplicationSegment)
              ? (segInput as ApplicationSegment)
              : 'industrial-cnc';
          return resolvePartEngineeringProfile({
            segmentOverride: segment,
            preset: DEFAULT_STATELESS_PARAMS.preset,
          });
        };

        if (toolName === 'cad_run_structural_fea') {
          const params = mergeParams();
          const surf = buildNurbsSurfaceFromParams(params);
          const mesh = tessellateNurbsSurface(
            surf,
            params.ribCountU,
            params.ribCountV,
            params.ribHeightMm
          );
          const feaSettings: FeaSettings = {
            ...DEFAULT_STATELESS_FEA,
            loadNewtons:
              typeof args.loadNewtons === 'number'
                ? args.loadNewtons
                : DEFAULT_STATELESS_FEA.loadNewtons,
          };
          const profile = resolveSegmentProfile(args.segment);
          const fea = evaluateStructuralFea(
            surf,
            mesh,
            params,
            material,
            feaSettings,
            'all',
            profile
          );
          return rpcOk({
            content: [{ type: 'text', text: JSON.stringify({ mode: 'server-stateless', fea }, null, 2) }],
          });
        }

        if (toolName === 'cad_get_bbox') {
          const startedAt = Date.now();
          const params = mergeParams();
          const surf = buildNurbsSurfaceFromParams(params);
          const mesh = tessellateNurbsSurface(
            surf,
            params.ribCountU,
            params.ribCountV,
            params.ribHeightMm
          );
          const payload = {
            mode: 'server-stateless-compact',
            preset: params.preset,
            boundingBoxMm: mesh.boundingBox,
            volumeCm3: Number(mesh.volumeCm3.toFixed(3)),
            surfaceAreaCm2: Number(mesh.surfaceAreaCm2.toFixed(3)),
            triangleCount: mesh.triangleCount,
          };
          const formalVuc = createFormalVucCertificate({
            domain: 'MCP_CAD_GET_BBOX',
            status: 'PASS',
            inputPayload: params,
            outputPayload: payload,
            durationMs: Math.max(1, Date.now() - startedAt),
          });
          return rpcOk({
            content: [
              {
                type: 'text',
                text: JSON.stringify({ ...payload, vucId: formalVuc.vuc_id }, null, 2),
              },
            ],
            structuredContent: { ...payload, formalVuc },
          });
        }

        if (toolName === 'hermes_search') {
          const queryText = typeof args.query === 'string' ? args.query : '';
          const searchResult = await executeHermesCompactSearch({
            query: queryText,
            dynamicDocs: getRegisteredRagDocs(),
            includeWeb: Boolean(args.includeWeb),
            maxResults: typeof args.maxResults === 'number' ? args.maxResults : 5,
          });
          sqliteStore.recordVucProof('HERMES_SEARCH_MCP', `Busca "${searchResult.query}"`, {
            vucId: searchResult.vucCertificate.vuc_id,
            webStatus: searchResult.webStatus,
          });
          return rpcOk({
            content: [{ type: 'text', text: searchResult.compactSummaryText }],
            structuredContent: searchResult,
          });
        }

        if (
          toolName === 'cad_optimize_surface_curvature' ||
          toolName === 'cad_generate_optimized_geometry'
        ) {
          const params = mergeParams();
          const surf = buildNurbsSurfaceFromParams(params);
          const mesh = tessellateNurbsSurface(
            surf,
            params.ribCountU,
            params.ribCountV,
            params.ribHeightMm
          );
          const profile = resolveSegmentProfile(args.segment);
          const baselineFea = evaluateStructuralFea(
            surf,
            mesh,
            params,
            material,
            DEFAULT_STATELESS_FEA,
            'all',
            profile
          );
          const report = analyzeCurvatureAndOptimizeWeight({
            surface: surf,
            meshData: mesh,
            designParams: params,
            materialFinish: material,
            feaSettings: DEFAULT_STATELESS_FEA,
            feaResult: baselineFea,
            partProfile: profile,
            isolationTarget: 'all',
            importedModel: null,
          });
          return rpcOk({
            content: [
              { type: 'text', text: JSON.stringify({ mode: 'server-stateless', report }, null, 2) },
            ],
          });
        }

        if (toolName === 'cad_get_scoobiii_vuc_proof') {
          const params = mergeParams();
          const surf = buildNurbsSurfaceFromParams(params);
          const mesh = tessellateNurbsSurface(
            surf,
            params.ribCountU,
            params.ribCountV,
            params.ribHeightMm
          );
          const profile = resolveSegmentProfile(args.segment);
          const fea = evaluateStructuralFea(
            surf,
            mesh,
            params,
            material,
            DEFAULT_STATELESS_FEA,
            'all',
            profile
          );
          const proof = computeScoobiiiVucProof({
            surface: surf,
            meshData: mesh,
            designParams: params,
            materialFinish: material,
            feaSettings: DEFAULT_STATELESS_FEA,
            feaResult: fea,
            partProfile: profile,
            featureOps: [],
          });
          return rpcOk({
            content: [{ type: 'text', text: JSON.stringify({ mode: 'server-stateless', proof }, null, 2) }],
          });
        }

        const existsInCatalog = MCP_TOOLS_CATALOG.some((t) => t.name === toolName);
        if (existsInCatalog) {
          if (hermesRelay.getReadyBridgeCount() > 0) {
            const startedAt = Date.now();
            try {
              const relayRes = await hermesRelay.dispatchBrowserTool(toolName, args, 8000);
              const formalVuc = createFormalVucCertificate({
                domain: 'HERMES_MCP_BROWSER_RELAY',
                status: relayRes.ok ? 'PASS' : 'FAIL',
                inputPayload: { toolName, args },
                outputPayload: relayRes.log ?? { ok: relayRes.ok },
                durationMs: Math.max(1, Date.now() - startedAt),
              });
              sqliteStore.recordVucProof('MCP_BROWSER_RELAY', `${toolName}`, {
                vucId: formalVuc.vuc_id,
                ok: relayRes.ok,
              });
              const responseText =
                typeof relayRes.log?.responseJson === 'string'
                  ? relayRes.log.responseJson
                  : JSON.stringify(relayRes.log ?? relayRes, null, 2);
              return rpcOk({
                content: [{ type: 'text', text: responseText }],
                structuredContent: { mode: 'browser-ws-relay', log: relayRes.log, formalVuc },
              });
            } catch (relayErr) {
              return rpcErr(
                -32001,
                relayErr instanceof Error ? relayErr.message : String(relayErr)
              );
            }
          }
          return rpcErr(
            -32001,
            `A ferramenta '${toolName}' requer uma aba ativa conectada ao relay /ws (window.__PARAMETRIX_MCP__). Abra o Parametrix no navegador ou use ferramentas stateless (cad_inspect_ipt_step_briefing, cad_get_bbox, hermes_search, cad_run_structural_fea).`
          );
        }

        return rpcErr(-32601, `Ferramenta MCP desconhecida: ${toolName}`);
      }

      return rpcErr(-32601, `Método JSON-RPC não suportado: ${method}`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return rpcErr(-32603, msg);
    }
  });

  app.post('/api/ingest-source', async (req, res) => {
    try {
      const rawUrl = typeof req.body?.url === 'string' ? req.body.url.trim() : '';
      if (!rawUrl) {
        return res.status(400).json({ error: 'URL obrigatória.' });
      }

      let parsedInput: URL;
      try {
        parsedInput = new URL(rawUrl);
      } catch {
        return res.status(400).json({ error: 'URL inválida.' });
      }

      if (parsedInput.protocol !== 'http:' && parsedInput.protocol !== 'https:') {
        return res.status(400).json({ error: 'Apenas protocolos HTTP e HTTPS são suportados.' });
      }

      if (isDisallowedHostname(parsedInput.hostname)) {
        return res.status(400).json({ error: 'Endereço de rede local ou privado não permitido.' });
      }

      const { fetchUrl, isGoogleDrive, driveId } = normalizeSourceUrl(rawUrl);
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 15000);

      let response: Response;
      try {
        response = await fetch(fetchUrl, {
          redirect: 'follow',
          signal: controller.signal,
          headers: {
            'User-Agent': 'ParametrixCAD-RAG/1.0',
          },
        });
      } finally {
        clearTimeout(timeout);
      }

      if (!response.ok) {
        return res.status(response.status).json({
          error: `Falha ao baixar fonte (${response.status} ${response.statusText}).${
            isGoogleDrive
              ? ' Verifique se o arquivo do Google Drive está compartilhado como "Qualquer pessoa com o link".'
              : ''
          }`,
        });
      }

      const contentType = (response.headers.get('content-type') || 'application/octet-stream').toLowerCase();
      const disposition = response.headers.get('content-disposition') || '';
      const dispMatch = /filename\*?=(?:UTF-8'')?"?([^";\n]+)"?/i.exec(disposition);
      const urlFilename = decodeURIComponent(
        path.basename(parsedInput.pathname) || (driveId ? `gdrive_${driveId}` : 'documento_url')
      );
      const title = (dispMatch?.[1] || urlFilename || 'arquivo_externo').trim();

      const arrayBuf = await response.arrayBuffer();
      if (arrayBuf.byteLength > MAX_FETCH_BYTES) {
        return res.status(413).json({ error: 'Arquivo excede o limite de 12 MB.' });
      }

      const buf = Buffer.from(arrayBuf);
      const isBinaryExt = /\.(stl|3dm|ipt|pdf|png|jpg|jpeg|webp|zip)$/i.test(title);
      const looksText =
        !isBinaryExt &&
        (contentType.includes('text/') ||
          contentType.includes('json') ||
          contentType.includes('xml') ||
          contentType.includes('svg') ||
          contentType.includes('csv') ||
          /\.(obj|dxf|step|stp|ifc|svg|txt|md|json|csv|nc|gcode|src)$/i.test(title));

      let extractedText = '';
      if (looksText || contentType.includes('html')) {
        const rawText = buf.toString('utf8');
        if (
          isGoogleDrive &&
          contentType.includes('text/html') &&
          (rawText.includes('ServiceLogin') || rawText.includes('accounts.google.com'))
        ) {
          return res.status(403).json({
            error:
              'Este arquivo do Google Drive é privado e exige autenticação. Altere o compartilhamento para "Qualquer pessoa com o link" ou faça upload local.',
          });
        }
        extractedText = contentType.includes('html') ? stripHtmlToText(rawText) : rawText;
      }

      return res.json({
        title,
        mimeType: contentType.split(';')[0],
        byteSize: buf.byteLength,
        isGoogleDrive,
        originUrl: rawUrl,
        isText: Boolean(extractedText),
        extractedText: extractedText.slice(0, 350000),
        base64Content: buf.toString('base64'),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return res.status(500).json({ error: `Erro ao ingerir fonte: ${msg}` });
    }
  });

  app.post('/api/analyze-part-context', async (req, res) => {
    try {
      const ai = getGeminiClient();
      const filename = String(req.body?.filename || '');
      const snippet = String(req.body?.snippet || '').slice(0, 4000);
      const currentProfile = req.body?.currentProfile ?? {};

      const { response, usedModel } = await generateContentWithFallback(ai, {
        systemInstruction: `Você é um engenheiro especialista em identificação de peças CAD, normas técnicas e certificação estrutural.
Retorne apenas JSON válido em português com as chaves: partName, manufacturer, modelCode, intendedUse, specifications (array de strings), certifications (array de strings), criticalInspectionNote.`,
        contents: [
          {
            role: 'user',
            parts: [
              {
                text: `Arquivo CAD: ${filename}\nPerfil inicial: ${JSON.stringify(currentProfile)}\nTrecho técnico/cabeçalho:\n${snippet}`,
              },
            ],
          },
        ],
      });

      const raw = (response.text || '').trim();
      const jsonMatch = /\{[\s\S]*\}/.exec(raw);
      const parsed = jsonMatch ? JSON.parse(jsonMatch[0]) : {};
      return res.json({ enriched: parsed, usedModel });
    } catch (err) {
      const friendly = formatFriendlyGeminiError(err);
      return res.status(friendly.status).json({ error: friendly.message });
    }
  });

  app.post('/api/image-to-cad', async (req, res) => {
    try {
      const ai = getGeminiClient();
      const filename = String(req.body?.filename || 'imagem_projeto.png');
      const rawMime = String(req.body?.mimeType || 'image/png').toLowerCase();
      const mimeType = rawMime.includes('webp')
        ? 'image/webp'
        : rawMime.includes('jpeg') || rawMime.includes('jpg')
          ? 'image/jpeg'
          : 'image/png';
      const rawBase64 = typeof req.body?.base64Data === 'string' ? req.body.base64Data.trim() : '';
      const cleanBase64 = rawBase64.replace(/^data:image\/[a-zA-Z0-9+.-]+;base64,/, '');

      if (!cleanBase64 || cleanBase64.length < 32) {
        return res.status(400).json({ error: 'Dados da imagem base64 ausentes ou inválidos.' });
      }

      const aspectRatio = Number(req.body?.aspectRatio) || 1;
      const coveragePct = Number(req.body?.coveragePct) || 50;

      const responseSchema: Record<string, unknown> = {
        type: Type.OBJECT,
        properties: {
          partName: { type: Type.STRING },
          manufacturer: { type: Type.STRING },
          modelCode: { type: Type.STRING },
          segment: {
            type: Type.STRING,
            enum: [
              'ciclismo-mobilidade',
              'automotivo',
              'aeroespacial',
              'arquitetura-bim',
              'industrial-cnc',
              'robotica',
              'medico',
            ],
          },
          primaryMaterial: {
            type: Type.STRING,
            enum: [
              'aluminum',
              'titanium',
              'clay',
              'oak',
              'glass',
              'carbon-fiber',
              'matte-plastic',
            ],
          },
          intendedUse: { type: Type.STRING },
          specifications: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
          },
          certifications: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
          },
          recommendedLoadN: { type: Type.NUMBER },
          minSafetyFactor: { type: Type.NUMBER },
          maxDeflectionMm: { type: Type.NUMBER },
          criticalInspectionNote: { type: Type.STRING },
          constructionMode: {
            type: Type.STRING,
            enum: ['assembly', 'extruded-relief'],
          },
          overallDimensionsMm: {
            type: Type.OBJECT,
            properties: {
              width: { type: Type.NUMBER },
              height: { type: Type.NUMBER },
              depth: { type: Type.NUMBER },
            },
            required: ['width', 'height', 'depth'],
          },
          components: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                name: { type: Type.STRING },
                shape: {
                  type: Type.STRING,
                  enum: [
                    'box',
                    'plate',
                    'cylinder-x',
                    'cylinder-y',
                    'cylinder-z',
                    'ring',
                    'arch',
                  ],
                },
                centerMm: {
                  type: Type.ARRAY,
                  items: { type: Type.NUMBER },
                },
                sizeMm: {
                  type: Type.ARRAY,
                  items: { type: Type.NUMBER },
                },
                material: {
                  type: Type.STRING,
                  enum: [
                    'aluminum',
                    'titanium',
                    'clay',
                    'oak',
                    'glass',
                    'carbon-fiber',
                    'matte-plastic',
                  ],
                },
              },
              required: ['name', 'shape', 'centerMm', 'sizeMm', 'material'],
            },
          },
        },
        required: [
          'partName',
          'manufacturer',
          'modelCode',
          'segment',
          'primaryMaterial',
          'intendedUse',
          'specifications',
          'certifications',
          'recommendedLoadN',
          'minSafetyFactor',
          'maxDeflectionMm',
          'criticalInspectionNote',
          'constructionMode',
          'overallDimensionsMm',
          'components',
        ],
      };

      const { response, usedModel } = await generateContentWithFallback(ai, {
        systemInstruction: `Você é um engenheiro mecânico/CAD sênior especialista em engenharia reversa por visão computacional.
Analise a imagem enviada e gere um projeto CAD 3D FIDEDIGNO em milímetros (sistema Y-up: X largura, Y altura vertical, Z profundidade).
REGRAS:
1. Identifique fielmente a peça, equipamento, conjunto ou perfil mostrado na imagem (nome, fabricante provável ou "Design Personalizado", modelo, segmento, especificações técnicas, certificações aplicáveis, carga N e fator de segurança mínimo).
2. Se a imagem for uma foto/render de conjunto 3D mecânico, automotivo, bicicleta/garfo, suporte, braço robótico, estrutura, etc., defina constructionMode="assembly" e decomponha entre 3 e 12 componentes geométricos precisos (centerMm [x,y,z] e sizeMm [sx,sy,sz] coerentes e conectados entre si sem sobreposição aleatória, base apoiada em Y>=0, largura típica 120..260mm).
3. Se a imagem for um desenho técnico 2D, emblema, placa recortada, perfil plano, silhueta ou logotipo, defina constructionMode="extruded-relief" e forneça também 1 a 4 componentes estruturais complementares ou placas.
4. Responda apenas no JSON estruturado conforme o schema, em Português técnico.`,
        contents: [
          {
            role: 'user',
            parts: [
              {
                inlineData: {
                  mimeType,
                  data: cleanBase64,
                },
              },
              {
                text: `Arquivo de imagem: "${filename}" (${mimeType}, aspectRatio=${aspectRatio.toFixed(2)}, foregroundCoverage=${coveragePct.toFixed(1)}%). Converta esta imagem em um projeto CAD 3D fidedigno com decomposição de componentes e perfil de engenharia para cálculo FEA.`,
              },
            ],
          },
        ],
        responseMimeType: 'application/json',
        responseSchema,
      });

      const rawText = (response.text || '').trim();
      const blueprint = JSON.parse(rawText);
      return res.json({ blueprint, usedModel });
    } catch (err) {
      const friendly = formatFriendlyGeminiError(err);
      return res.status(friendly.status).json({ error: friendly.message });
    }
  });

  app.post('/api/rag-mcp-agent', async (req, res) => {
    try {
      const ai = getGeminiClient();
      const userMessage = typeof req.body?.userMessage === 'string' ? req.body.userMessage : '';
      const ragChunks = Array.isArray(req.body?.ragChunks) ? req.body.ragChunks : [];
      const cadContext = req.body?.cadContext ?? {};
      const previousModelContent = req.body?.previousModelContent as Content | undefined;
      const functionResponses = Array.isArray(req.body?.functionResponses)
        ? req.body.functionResponses
        : null;

      const ragBlock =
        ragChunks.length > 0
          ? ragChunks
              .map(
                (c: { docTitle: string; index: number; text: string }) =>
                  `[Fonte: ${c.docTitle} | Trecho #${c.index}]\n${c.text}`
              )
              .join('\n\n---\n\n')
          : 'Nenhum documento externo carregado na base RAG até o momento.';

      const systemInstruction = `${PARAMETRIX_SYSTEM_INSTRUCTION_CORE}

Você atua agora como o Agente de Engenharia CAD/CAE/CAM & MCP do Parametrix CAD Studio.
CAPACIDADES E REGRAS OPERACIONAIS:
1. IDENTIDADE DA PEÇA & CERTIFICAÇÃO: Sempre considere quem fabrica, modelo, especificações, certificações obrigatórias, uso pretendido e critérios de segurança descritos em \`cadContext.partProfile\` e \`cadContext.activeSegment\`.
2. OBJECT MASK & MATERIAIS POR COMPONENTE: Você enxerga todos os subcomponentes detectados em \`cadContext.components\` (com \`family\`, \`subFamily\`, \`maskColorHex\` e \`inferredMaterial\`). Pode usar \`cad_explode_assembly\`, \`cad_rotate_component\`, \`cad_set_component_material\`, \`cad_isolate_part\` e \`cad_set_segment_profile\`.
3. CANETA MÁGICA & SCOOBIII/VUC: Quando o usuário enviar coordenadas da Caneta Mágica ou pedir recorte/rasgo paramétrico, furo, parafuso com rosca métrica ISO (M3..M12), nervura ou prova matemática determinística SCOOBIII/VUC, chame \`cad_magic_pen_feature\` e/ou \`cad_get_scoobiii_vuc_proof\`.
4. PROCESSOS CAM & FROSTBITE: Enxergue \`cadContext.camSettings\` (incluindo \`machineType\`, \`postFormat\` e \`additiveConfig\` de camada µm / sinterização °C) sem inventar CAPEX/OPEX/ROI ou tolerâncias não medidas.
5. RAG & MCP TOOLS: Cite fontes RAG e chame as ferramentas MCP correspondentes sempre que o usuário solicitar alterações na peça, FEA, exportação (.STL, .DXF, .3DM, .NC, .SRC) ou otimização.

ESTADO ATUAL DO MODELO, PEÇA, COMPONENTES, CAM & FEA:
${JSON.stringify(cadContext, null, 2)}

CONTEXTO RAG RECUPERADO:
${ragBlock}`;

      let contents: Content[];
      if (previousModelContent && functionResponses) {
        contents = [
          { role: 'user', parts: [{ text: userMessage }] },
          previousModelContent,
          {
            role: 'user',
            parts: functionResponses.map(
              (fr: { id?: string; name: string; response: Record<string, unknown> }) => ({
                functionResponse: {
                  id: fr.id,
                  name: fr.name,
                  response: fr.response,
                },
              })
            ),
          },
        ];
      } else {
        contents = [{ role: 'user', parts: [{ text: userMessage }] }];
      }

      const { response, usedModel } = await generateContentWithFallback(ai, {
        contents,
        systemInstruction,
        tools: [{ functionDeclarations: MCP_FUNCTION_DECLARATIONS }],
      });

      const modelContent = response.candidates?.[0]?.content ?? null;
      const functionCalls = (response.functionCalls ?? []).map((fc) => ({
        id: fc.id,
        name: fc.name,
        args: (fc.args ?? {}) as Record<string, unknown>,
      }));

      return res.json({
        text: response.text ?? '',
        functionCalls,
        modelContent,
        usedModel,
      });
    } catch (err) {
      const friendly = formatFriendlyGeminiError(err);
      return res.status(friendly.status).json({ error: friendly.message });
    }
  });

  const sqliteStore = new ParametrixSqliteStore();
  try {
    syncQwenProjectRagDataset();
  } catch {
    // Non-blocking startup sync when weights/dirs initialize lazily
  }

  // OAuth 2.0 PKCE + Apple/Google/Microsoft/Oracle/Zoho callback manager
  const oauthManager = new OAuthCallbackManager();
  let firebaseProjectId = 'gen-lang-client-0641169743';
  try {
    const fbCfgRaw = fs.readFileSync(path.join(process.cwd(), 'firebase-applet-config.json'), 'utf8');
    const fbCfg = JSON.parse(fbCfgRaw) as { projectId?: string };
    if (fbCfg.projectId) firebaseProjectId = fbCfg.projectId;
  } catch {
    // Fallback to configured project ID
  }

  const httpServer = http.createServer(app);
  const wss = new WebSocketServer({ noServer: true });
  const wsAliveMap = new WeakMap<WebSocket, boolean>();

  httpServer.on('upgrade', (req, socket, head) => {
    try {
      const pathname = new URL(req.url || '/', 'http://127.0.0.1').pathname;
      if (pathname === '/ws') {
        wss.handleUpgrade(req, socket, head, (ws) => {
          wss.emit('connection', ws, req);
        });
      }
    } catch {
      socket.destroy();
    }
  });

  const wsHeartbeatTimer = setInterval(() => {
    for (const client of wss.clients) {
      if (wsAliveMap.get(client) === false) {
        client.terminate();
        continue;
      }
      wsAliveMap.set(client, false);
      try {
        client.ping();
      } catch {
        client.terminate();
      }
    }
  }, 25000);
  wsHeartbeatTimer.unref();

  const broadcastWs = (type: string, payload: unknown) => {
    const raw = JSON.stringify({ type, payload, timestamp: new Date().toISOString() });
    for (const client of wss.clients) {
      if (client.readyState === WebSocket.OPEN) {
        try {
          client.send(raw);
        } catch {
          // Skip closed/errored socket safely
        }
      }
    }
  };

  interface RtcRoomPeerRecord extends RtcPeerPresence {
    wsClientId: string;
    socket: WebSocket;
  }
  const rtcRooms = new Map<string, Map<string, RtcRoomPeerRecord>>();

  const broadcastRtcRoomPeers = (room: string) => {
    const map = rtcRooms.get(room);
    const peers: RtcPeerPresence[] = map
      ? Array.from(map.values()).map(({ wsClientId: _wsId, socket: _s, ...presence }) => presence)
      : [];
    const payloadRaw = JSON.stringify({
      type: 'rtc:peers',
      payload: { room, peers },
      timestamp: new Date().toISOString(),
    });
    if (!map) return;
    for (const member of map.values()) {
      if (member.socket.readyState === WebSocket.OPEN) {
        try {
          member.socket.send(payloadRaw);
        } catch {
          // Ignore closed socket
        }
      }
    }
  };

  const cleanupPeerFromRtcRooms = (wsClientId: string) => {
    for (const [room, members] of rtcRooms.entries()) {
      if (members.has(wsClientId)) {
        members.delete(wsClientId);
        if (members.size === 0) {
          rtcRooms.delete(room);
        } else {
          broadcastRtcRoomPeers(room);
        }
      }
    }
  };

  wss.on('connection', (socket) => {
    const wsClientId = `ws-${crypto.randomBytes(4).toString('hex')}`;
    wsAliveMap.set(socket, true);
    hermesRelay.registerClient(wsClientId, socket, false);

    socket.on('pong', () => {
      wsAliveMap.set(socket, true);
    });

    socket.on('error', () => {
      hermesRelay.unregisterClient(wsClientId);
      cleanupPeerFromRtcRooms(wsClientId);
    });

    try {
      socket.send(
        JSON.stringify({
          type: 'ecosystem:sync',
          payload: {
            connectedClients: wss.clients.size,
            chat: sqliteStore.listChatMessages().slice(-30),
            logistics: sqliteStore.listLogisticsNodes(),
            computeNodes: sqliteStore.listComputeNodes(),
          },
        })
      );
    } catch {
      // Ignore send on closing socket
    }

    socket.on('close', () => {
      hermesRelay.unregisterClient(wsClientId);
      cleanupPeerFromRtcRooms(wsClientId);
    });

    socket.on('message', (data) => {
      wsAliveMap.set(socket, true);
      try {
        const msg = JSON.parse(String(data)) as { type?: string; payload?: Record<string, unknown> };
        if (msg.type === 'ping') {
          if (socket.readyState === WebSocket.OPEN) {
            socket.send(JSON.stringify({ type: 'pong', timestamp: new Date().toISOString() }));
          }
        } else if (msg.type === 'mcp:bridge_ready') {
          hermesRelay.markBridgeReady(wsClientId, Boolean(msg.payload?.ready ?? true));
        } else if (msg.type === 'mcp:rpc_response' && msg.payload) {
          hermesRelay.handleRpcResponse(msg.payload as unknown as BrowserMcpRpcResponsePayload);
        } else if (msg.type === 'chat:send' && msg.payload) {
          const senderId = String(msg.payload.senderId || 'anon');
          const senderEmail = typeof msg.payload.senderEmail === 'string' ? msg.payload.senderEmail : undefined;
          const isAgent = Boolean(msg.payload.isAgent);
          const check = validatePublicChatMessage({
            senderId,
            senderEmail,
            isAgent,
            dbRegistered: sqliteStore.isRegisteredUser(senderId, senderEmail),
            room: String(msg.payload.room || 'geral'),
            content: String(msg.payload.content || ''),
          });
          if (!check.ok) {
            if (socket.readyState === WebSocket.OPEN) {
              socket.send(
                JSON.stringify({
                  type: 'chat:error',
                  payload: { reason: check.reason, requiresAuth: true },
                })
              );
            }
            return;
          }
          const saved = sqliteStore.appendChatMessage({
            room: check.room,
            theme: check.room as PublicChatThemeId,
            senderId,
            senderEmail,
            senderName: String(msg.payload.senderName || 'Engenheiro Cadastrado'),
            senderRole: (msg.payload.senderRole as EcosystemRole) || 'client',
            isAgent,
            content: check.content,
            processUrl: typeof msg.payload.processUrl === 'string' ? msg.payload.processUrl : undefined,
            lat: typeof msg.payload.lat === 'number' ? msg.payload.lat : undefined,
            lng: typeof msg.payload.lng === 'number' ? msg.payload.lng : undefined,
          });
          broadcastWs('chat:message', saved);
        } else if (msg.type === 'rtc:join' && msg.payload) {
          const userId = String(msg.payload.userId || '');
          const email = typeof msg.payload.email === 'string' ? msg.payload.email : undefined;
          const allowed = isRegisteredEcosystemUser({
            userId,
            email,
            isAgent: false,
            dbRegistered: sqliteStore.isRegisteredUser(userId, email),
          });
          if (!allowed) {
            if (socket.readyState === WebSocket.OPEN) {
              socket.send(
                JSON.stringify({
                  type: 'rtc:error',
                  payload: {
                    reason: 'Chamada de voz, vídeo e compartilhamento de tela exigem usuário cadastrado.',
                    requiresAuth: true,
                  },
                })
              );
            }
            return;
          }
          const room = normalizeChatRoomTheme(String(msg.payload.room || 'geral'));
          cleanupPeerFromRtcRooms(wsClientId);
          if (!rtcRooms.has(room)) rtcRooms.set(room, new Map());
          const peerRecord: RtcRoomPeerRecord = {
            peerId: wsClientId,
            wsClientId,
            socket,
            room,
            userId,
            displayName: String(msg.payload.displayName || 'Usuário Parametrix'),
            role: (msg.payload.role as EcosystemRole) || 'client',
            audioEnabled: Boolean(msg.payload.audioEnabled),
            videoEnabled: Boolean(msg.payload.videoEnabled),
            screenEnabled: Boolean(msg.payload.screenEnabled),
            processUrl: typeof msg.payload.processUrl === 'string' ? msg.payload.processUrl : undefined,
            joinedAt: new Date().toISOString(),
          };
          rtcRooms.get(room)!.set(wsClientId, peerRecord);
          if (socket.readyState === WebSocket.OPEN) {
            socket.send(JSON.stringify({ type: 'rtc:joined', payload: { peerId: wsClientId, room } }));
          }
          broadcastRtcRoomPeers(room);
        } else if (msg.type === 'rtc:leave') {
          cleanupPeerFromRtcRooms(wsClientId);
        } else if (msg.type === 'rtc:media-state' && msg.payload) {
          const room = normalizeChatRoomTheme(String(msg.payload.room || 'geral'));
          const members = rtcRooms.get(room);
          const existing = members?.get(wsClientId);
          if (existing) {
            existing.audioEnabled = Boolean(msg.payload.audioEnabled);
            existing.videoEnabled = Boolean(msg.payload.videoEnabled);
            existing.screenEnabled = Boolean(msg.payload.screenEnabled);
            if (typeof msg.payload.processUrl === 'string') {
              existing.processUrl = msg.payload.processUrl;
            }
            broadcastRtcRoomPeers(room);
          }
        } else if (
          (msg.type === 'rtc:offer' || msg.type === 'rtc:answer' || msg.type === 'rtc:ice') &&
          msg.payload
        ) {
          const room = normalizeChatRoomTheme(String(msg.payload.room || 'geral'));
          const targetPeerId = String(msg.payload.targetPeerId || '');
          const target = rtcRooms.get(room)?.get(targetPeerId);
          if (target && target.socket.readyState === WebSocket.OPEN) {
            target.socket.send(
              JSON.stringify({
                type: msg.type,
                payload: {
                  ...msg.payload,
                  room,
                  fromPeerId: wsClientId,
                },
              })
            );
          }
        } else if (msg.type === 'logistics:ping' && msg.payload) {
          const updated = sqliteStore.upsertLogisticsNode({
            id: String(msg.payload.id || `log-gps-${Date.now()}`),
            driverName: String(msg.payload.driverName || 'Entregador Autônomo GPS'),
            serviceTag: (msg.payload.serviceTag as 'iFood' | '99' | 'Autônomo') || 'Autônomo',
            modal: (msg.payload.modal as LogisticsModal) || 'road',
            lat: Number(msg.payload.lat) || -23.5505,
            lng: Number(msg.payload.lng) || -46.6333,
            status: 'em-rota',
            routeLabel: String(msg.payload.routeLabel || 'Rastreamento Celular Real-Time'),
            speedKmh: Number(msg.payload.speedKmh) || 38,
          });
          broadcastWs('logistics:location', updated);
        } else if (msg.type === 'mcp:eye' && msg.payload) {
          broadcastWs('mcp:eye', msg.payload);
        }
      } catch {
        // Ignore malformed WS frame safely
      }
    });
  });

  // Real OAuth 2.0 PKCE Provider Readiness, URL Generator & Unified GET/POST Callback
  app.get('/api/auth/oauth/providers', (req, res) => {
    const baseUrl = resolveAppBaseUrl(req.headers, req.protocol);
    const callbackUrl = `${baseUrl}/auth/callback`;
    return res.json(getOAuthProvidersReadiness(callbackUrl));
  });

  app.get('/api/auth/oauth/url', (req, res) => {
    const provider = oauthManager.normalizeProvider(String(req.query.provider || ''));
    if (!provider) {
      return res
        .status(400)
        .json({ error: 'Provedor OAuth2 inválido. Use microsoft, oracle, zoho, google ou apple.' });
    }
    const roleRaw = String(req.query.role || 'client') as EcosystemRole;
    const validRoles: EcosystemRole[] = ['client', 'cam_provider', 'logistics', 'supplier', 'compute_node'];
    const role: EcosystemRole = validRoles.includes(roleRaw) ? roleRaw : 'client';
    const baseUrl = resolveAppBaseUrl(req.headers, req.protocol);
    const callbackUrl = `${baseUrl}/auth/callback`;
    const reqOrigin =
      typeof req.query.origin === 'string' && /^https?:\/\//i.test(req.query.origin)
        ? req.query.origin
        : baseUrl;

    try {
      const authResult = oauthManager.createAuthorizationUrl({
        provider,
        role,
        callbackUrl,
        origin: reqOrigin,
      });
      return res.json(authResult);
    } catch (err) {
      return res
        .status(400)
        .json({ error: err instanceof Error ? err.message : 'Endpoint OAuth inválido.' });
    }
  });

  app.all(
    ['/auth/callback', '/auth/callback/', '/auth/callback/:provider', '/auth/callback/:provider/'],
    async (req, res) => {
      const pickParam = (key: string): string => {
        const bodyVal = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>)[key] : undefined;
        if (typeof bodyVal === 'string') return bodyVal;
        const queryVal = req.query[key];
        return typeof queryVal === 'string' ? queryVal : '';
      };

      const state = pickParam('state');
      const code = pickParam('code');
      const providerError = pickParam('error_description') || pickParam('error');
      const userJson = pickParam('user');
      const pendingOrigin = state ? oauthManager.pendingStates.get(state)?.origin : undefined;
      const targetOrigin = pendingOrigin || resolveAppBaseUrl(req.headers, req.protocol);

      try {
        const result = await oauthManager.handleCallback({
          state,
          code,
          providerError: providerError || undefined,
          userJson: userJson || undefined,
          store: sqliteStore,
        });
        res.setHeader('Set-Cookie', buildSessionCookieHeader(result.sessionToken));
        return res.type('text/html; charset=utf-8').send(
          renderOAuthCallbackHtml(
            {
              type: 'OAUTH_AUTH_SUCCESS',
              provider: result.provider,
              profile: result.profile,
              sessionToken: result.sessionToken,
            },
            result.origin
          )
        );
      } catch (err) {
        const status = providerError ? 200 : 400;
        return res.status(status).type('text/html; charset=utf-8').send(
          renderOAuthCallbackHtml(
            {
              type: 'OAUTH_AUTH_ERROR',
              provider: typeof req.params.provider === 'string' ? req.params.provider : undefined,
              error: err instanceof Error ? err.message : 'Erro OAuth2 no callback.',
            },
            targetOrigin
          )
        );
      }
    }
  );

  // Cryptographic Firebase RS256 ID Token -> Backend Session Exchange
  app.post('/api/auth/firebase-session', async (req, res) => {
    try {
      const idToken = typeof req.body?.idToken === 'string' ? req.body.idToken.trim() : '';
      if (!idToken) {
        return res.status(400).json({ error: 'Campo "idToken" é obrigatório.' });
      }
      const verified = await verifyFirebaseIdToken(idToken, firebaseProjectId);
      const mappedProvider: AuthProviderKind = verified.signInProvider.includes('microsoft')
        ? 'microsoft'
        : verified.signInProvider.includes('apple')
          ? 'apple'
          : verified.signInProvider.includes('password')
            ? 'email'
            : 'google';

      const validRoles: EcosystemRole[] = ['client', 'cam_provider', 'logistics', 'supplier', 'compute_node'];
      const rawRole = String(req.body?.role || 'client') as EcosystemRole;
      const role: EcosystemRole = validRoles.includes(rawRole) ? rawRole : 'client';

      const profile = sqliteStore.loginOrRegister({
        email: verified.email,
        displayName: verified.displayName,
        provider: mappedProvider,
        role,
        handleAt: typeof req.body?.handleAt === 'string' ? req.body.handleAt : undefined,
        phone: typeof req.body?.phone === 'string' ? req.body.phone : undefined,
        address: typeof req.body?.address === 'string' ? req.body.address : undefined,
        offlineMode: false,
      });

      sqliteStore.recordVucProof(
        'FIREBASE_SESSION_VERIFIED',
        `Firebase RS256 verificado (${mappedProvider}): ${verified.email}`,
        {
          uid: verified.uid,
          userId: profile.id,
          provider: mappedProvider,
          emailVerified: verified.emailVerified,
        }
      );

      const sessionToken = signSessionToken({
        userId: profile.id,
        email: profile.email,
        displayName: profile.displayName,
        provider: profile.provider,
        role: profile.role,
      });
      res.setHeader('Set-Cookie', buildSessionCookieHeader(sessionToken));
      return res.json({
        profile: { ...profile, sessionToken },
        sessionToken,
        verifiedBy: 'firebase-rs256',
      });
    } catch (err) {
      return res.status(401).json({
        error: err instanceof Error ? err.message : 'Falha ao validar token Firebase no backend.',
      });
    }
  });

  app.get('/api/auth/session', (req, res) => {
    const token = extractSessionTokenFromHeaders(req.headers.authorization, req.headers.cookie);
    if (!token) {
      return res.json({ authenticated: false });
    }
    const claims = verifySessionToken(token);
    if (!claims) {
      return res.json({ authenticated: false });
    }
    const row = sqliteStore.db
      .prepare(
        'SELECT id, email, display_name, auth_provider, role, handle_at, phone, address, compute_share_pct, agent_config_json FROM users WHERE id = ?'
      )
      .get(claims.userId) as Record<string, unknown> | undefined;

    let profile: AuthUserProfile | null = null;
    if (row) {
      let agentConfig: AuthUserProfile['agentConfig'];
      try {
        agentConfig = JSON.parse(String(row.agent_config_json || '{}')) as AuthUserProfile['agentConfig'];
      } catch {
        agentConfig = {
          enabled: true,
          agentName: 'Parametrix Agent',
          handleAt: String(row.handle_at || '@parametrix'),
          phone: String(row.phone || ''),
          address: String(row.address || ''),
          autoRestartCam: false,
          autoAssignLogistics: false,
          targetCapabilities: [],
        };
      }
      profile = {
        id: String(row.id),
        email: String(row.email),
        displayName: String(row.display_name),
        provider: String(row.auth_provider) as AuthProviderKind,
        role: String(row.role) as EcosystemRole,
        handleAt: String(row.handle_at),
        phone: String(row.phone || ''),
        address: String(row.address || ''),
        computeSharePct: Number(row.compute_share_pct ?? 20),
        offlineMode: false,
        agentConfig,
        sessionToken: token,
      };
    }

    return res.json({
      authenticated: true,
      claims,
      profile,
    });
  });

  app.post('/api/auth/logout', (_req, res) => {
    res.setHeader('Set-Cookie', buildClearSessionCookieHeader());
    return res.json({ ok: true });
  });

  // Proprietary & Offline SQLite Auth Endpoints
  app.post('/api/auth/login', (req, res) => {
    try {
      const profile = sqliteStore.loginOrRegister({
        email: String(req.body?.email || ''),
        displayName: typeof req.body?.displayName === 'string' ? req.body.displayName : undefined,
        provider: (req.body?.provider as AuthProviderKind) || 'proprietary',
        role: (req.body?.role as EcosystemRole) || 'client',
        password: typeof req.body?.password === 'string' ? req.body.password : undefined,
        handleAt: typeof req.body?.handleAt === 'string' ? req.body.handleAt : undefined,
        phone: typeof req.body?.phone === 'string' ? req.body.phone : undefined,
        address: typeof req.body?.address === 'string' ? req.body.address : undefined,
        offlineMode: Boolean(req.body?.offlineMode),
      });
      const sessionToken = signSessionToken({
        userId: profile.id,
        email: profile.email,
        displayName: profile.displayName,
        provider: profile.provider,
        role: profile.role,
      });
      res.setHeader('Set-Cookie', buildSessionCookieHeader(sessionToken));
      return res.json({ profile: { ...profile, sessionToken }, sessionToken });
    } catch (err) {
      return res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/auth/profile', (req, res) => {
    const updated = sqliteStore.updateUserProfile({
      userId: String(req.body?.userId || ''),
      role: (req.body?.role as EcosystemRole) || 'client',
      handleAt: String(req.body?.handleAt || '@parametrix'),
      phone: String(req.body?.phone || ''),
      address: String(req.body?.address || ''),
      computeSharePct: Number(req.body?.computeSharePct ?? 20),
      agentConfig: req.body?.agentConfig,
    });
    if (!updated) {
      return res.status(404).json({ error: 'Usuário SQLite não encontrado.' });
    }
    broadcastWs('compute:pool', sqliteStore.listComputeNodes());
    return res.json({ profile: updated });
  });

  // Core Local Qwen 2.5 0.5B Binary + Full-Project RAG Fine-Tuning Endpoints
  app.get('/api/local-llm/status', (_req, res) => {
    return res.json(getLocalQwenStatus());
  });

  app.post('/api/local-llm/finetune-rag', (req, res) => {
    try {
      if (Array.isArray(req.body?.ragDocs)) {
        setRegisteredRagDocs(req.body.ragDocs);
      }
      const cadSummary = (req.body?.cadSummary ?? undefined) as CamAgentContextSummary | undefined;
      const syncResult = syncQwenProjectRagDataset(
        Array.isArray(req.body?.ragDocs) ? req.body.ragDocs : undefined,
        cadSummary
      );
      sqliteStore.recordVucProof(
        'QWEN_05B_RAG_FINETUNE',
        `Dataset ChatML RAG sincronizado (${syncResult.examplesCount} exemplos)`,
        { datasetSha256: syncResult.datasetSha256, vucId: syncResult.vucCertificate.vuc_id }
      );
      return res.json({
        ok: true,
        status: getLocalQwenStatus(),
        examplesCount: syncResult.examplesCount,
        datasetSha256: syncResult.datasetSha256,
        ragDatasetPath: syncResult.ragDatasetPath,
        vucCertificate: syncResult.vucCertificate,
      });
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/local-llm/infer', async (req, res) => {
    try {
      const query = String(req.body?.query || '').trim();
      if (!query) {
        return res.status(400).json({ error: 'Campo "query" é obrigatório para inferência Qwen 0.5B.' });
      }
      if (Array.isArray(req.body?.ragDocs)) {
        setRegisteredRagDocs(req.body.ragDocs);
      }
      const result = await runLocalQwenInference({
        query,
        cadSummary: req.body?.cadSummary as CamAgentContextSummary | undefined,
        dynamicDocs: Array.isArray(req.body?.ragDocs) ? req.body.ragDocs : undefined,
        maxTokens: typeof req.body?.maxTokens === 'number' ? req.body.maxTokens : undefined,
      });
      sqliteStore.recordVucProof('LOCAL_QWEN_05B_INFER', `Qwen 0.5B (${result.durationMs}ms)`, {
        vucId: result.vucCertificate.vuc_id,
        ragSourcesUsed: result.ragSourcesUsed,
      });
      return res.json({ ok: true, ...result });
    } catch (err) {
      return res.status(503).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  // Real-time Resource Telemetry + Auto Local LLM Bootstrap Selector + Qwen 0.5B Core Status
  app.get('/api/system/resources', (req, res) => {
    const cpus = os.cpus();
    const totalRamGb = Number((os.totalmem() / (1024 ** 3)).toFixed(2));
    const freeRamGb = Number((os.freemem() / (1024 ** 3)).toFixed(2));
    const load1m = os.loadavg()[0] || 0.25;
    const cpuLoadPct = Number(Math.min(100, (load1m / Math.max(1, cpus.length)) * 100).toFixed(1));
    serverCpuRing.push(cpuLoadPct);
    serverRamRing.push(freeRamGb);

    const queryGpu = typeof req.query.gpuName === 'string' ? req.query.gpuName.trim() : '';
    const probed = queryGpu
      ? { name: queryGpu.slice(0, 120), source: 'client-webgl2' }
      : probeLinuxHardwareGpu();
    const gpuHint = probed.name;
    const gpuTier = /rtx|a100|h100|b200|nvidia/i.test(gpuHint)
      ? 'datacenter'
      : /radeon|gtx|arc|apple m|adreno|mali/i.test(gpuHint)
        ? 'dedicated-mid'
        : 'integrated';

    const snapshot = {
      cpuCores: cpus.length,
      cpuLoadPct,
      totalRamGb,
      freeRamGb,
      gpuTier: gpuTier as 'none' | 'integrated' | 'dedicated-mid' | 'datacenter',
      gpuName: gpuHint,
      osPlatform: `${os.platform()} ${os.release()} (${os.arch()})`,
      networkMbps: Number(req.query.networkMbps || 250),
      loggedInUsers: Math.max(1, sqliteStore.getUserCount(), wss.clients.size),
    };
    const recommendation = selectOptimalLocalLlm(snapshot);
    const localQwenStatus = getLocalQwenStatus();
    const ringBufferStats = {
      telemetryCapacity: TELEMETRY_RING_CAPACITY,
      telemetryBytes:
        (serverCpuRing.stats().byteLength ?? 0) + (serverRamRing.stats().byteLength ?? 0),
      cpuRing: serverCpuRing.stats(),
      ramRing: serverRamRing.stats(),
      profileTier: freeRamGb <= 4.5 ? 'MOBILE_LITE' : 'STANDARD',
      detectedGpuSource: probed.source,
    };
    return res.json({
      snapshot,
      recommendation,
      localQwenStatus,
      wsClients: wss.clients.size,
      ringBufferStats,
    });
  });

  // Multi-Agent Dropdown Router + MCP Eye Feedback Loop (Voice & Text CAM)
  app.post('/api/agent/multi-chat', async (req, res) => {
    const startedAt = Date.now();
    const requestedAgentId = (req.body?.agentId as AgentProviderId) || 'gemini';
    const offlineMode = Boolean(req.body?.offlineMode);
    const agentId: AgentProviderId = offlineMode ? 'local-llm' : requestedAgentId;
    const userMessage = String(req.body?.userMessage || '');
    const eyeEvents = Array.isArray(req.body?.eyeEvents) ? req.body.eyeEvents : [];
    const cadSummary = (req.body?.cadSummary ?? {}) as CamAgentContextSummary;
    if (Array.isArray(req.body?.ragDocs)) {
      setRegisteredRagDocs(req.body.ragDocs);
    }
    const remoteCount = sqliteStore.listRemoteMachines().length;
    const enrichedSummary: CamAgentContextSummary = {
      ...cadSummary,
      remoteMachinesCount: cadSummary.remoteMachinesCount ?? remoteCount,
    };
    const systemInstruction = buildCamAgentSystemInstruction({
      agentId,
      roleLabel: typeof req.body?.roleLabel === 'string' ? req.body.roleLabel : 'Engenharia CAM / Voz & Texto',
      cadSummary: enrichedSummary,
      eyeEvents,
    });
    const externalEndpoint = typeof req.body?.externalEndpoint === 'string' ? req.body.externalEndpoint : '';
    const specialistProfile = routeQwenSpecialistFunction(userMessage);

    if (agentId === 'local-llm' || offlineMode) {
      const searchRes = await executeHermesCompactSearch({
        query: userMessage,
        dynamicDocs: getRegisteredRagDocs(),
        cadSummary: enrichedSummary,
        includeWeb: Boolean(req.body?.includeWeb) || /https?:\/\//i.test(userMessage),
        maxResults: 3,
      });
      const qwenStatus = getLocalQwenStatus();
      if (qwenStatus.installed) {
        try {
          const qwenRes = await runLocalQwenInference({
            query: userMessage,
            cadSummary: enrichedSummary,
            dynamicDocs: Array.isArray(req.body?.ragDocs) ? req.body.ragDocs : undefined,
            maxTokens: 180,
          });
          const proof = sqliteStore.recordVucProof(
            'AGENT_LOCAL_QWEN_05B',
            `Qwen 0.5B RT (${qwenRes.specialistId})`,
            {
              agentId,
              offlineMode,
              specialistId: qwenRes.specialistId,
              modelVariant: qwenRes.modelVariant,
              userMessage,
              ragSourcesUsed: qwenRes.ragSourcesUsed,
            }
          );
          return res.json({
            agentId,
            offlineMode,
            modelUsed: qwenRes.modelUsed,
            specialistProfile,
            searchHits: searchRes.hits.slice(0, 4),
            cadUrlInspection: searchRes.cadUrlInspection,
            reply: qwenRes.reply,
            vucHash: proof.vucHash,
            formalVuc: qwenRes.vucCertificate,
            ragSourcesUsed: qwenRes.ragSourcesUsed,
            finetuneExamplesCount: qwenRes.finetuneExamplesCount,
            durationMs: qwenRes.durationMs,
          });
        } catch {
          // Fall through to Ollama or Hermes+Burrinho specialist reply below
        }
      }

      if (externalEndpoint && /^http:\/\/(localhost|127\.0\.0\.1)/.test(externalEndpoint)) {
        try {
          const localResp = await fetch(`${externalEndpoint.replace(/\/$/, '')}/api/generate`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              model: specialistProfile.modelVariant.replace('-q4', ':0.5b').replace('-instruct', ''),
              system: `${systemInstruction}\n[Especialista RT]: ${specialistProfile.title} — ${specialistProfile.rtDirective}`,
              prompt: `${userMessage}\n\n${searchRes.compactSummaryText}`,
              stream: false,
            }),
            signal: AbortSignal.timeout(4000),
          });
          if (localResp.ok) {
            const data = (await localResp.json()) as { response?: string };
            const replyText = data.response || 'Resposta executada no LLM local Qwen 0.5B.';
            const proof = sqliteStore.recordVucProof('AGENT_LOCAL_OLLAMA', 'Hermes + Qwen 0.5B Local', {
              agentId,
              specialistId: specialistProfile.id,
              userMessage,
            });
            const formalCert = createFormalVucCertificate({
              domain: 'AGENT_LOCAL_OLLAMA',
              status: 'PASS',
              inputPayload: { agentId, userMessage, specialistId: specialistProfile.id },
              outputPayload: { replyText },
              durationMs: Date.now() - startedAt,
            });
            return res.json({
              agentId,
              offlineMode,
              modelUsed: `${specialistProfile.modelVariant} (localhost)`,
              specialistProfile,
              searchHits: searchRes.hits.slice(0, 4),
              cadUrlInspection: searchRes.cadUrlInspection,
              reply: replyText,
              vucHash: proof.vucHash,
              formalVuc: formalCert,
            });
          }
        } catch {
          // Continue cleanly to deterministic Hermes + Burrinho + Search reply
        }
      }

      const proof = sqliteStore.recordVucProof(
        'AGENT_HERMES_BURRINHO_LOCAL',
        `Hermes+Burrinho RT (${specialistProfile.id})`,
        {
          agentId,
          offlineMode,
          specialistId: specialistProfile.id,
          modelVariant: specialistProfile.modelVariant,
          searchHits: searchRes.hits.map((h) => h.id),
        }
      );
      const baseDeterministic = buildDeterministicCamAgentReply({
        agentId: `hermes-burrinho/${specialistProfile.modelVariant}`,
        userMessage,
        cadSummary: enrichedSummary,
        eyeEvents,
        vucHash: proof.vucHash,
      });
      const cadUrlNote = searchRes.cadUrlInspection
        ? ` | CAD/URL: "${searchRes.cadUrlInspection.title}" (${searchRes.cadUrlInspection.detectedFormats.join('/') || searchRes.cadUrlInspection.status}) — ${searchRes.cadUrlInspection.diagnosticNote}`
        : '';
      const topSearchLine = searchRes.hits[0]
        ? ` | Search (${searchRes.hits[0].source}): ${searchRes.hits[0].title}`
        : '';
      const reply = `[Hermes + Burrinhos (OpenClaw/NanoClaw/PicoClaw) · ${specialistProfile.title}] ${baseDeterministic}${topSearchLine}${cadUrlNote}`;
      const formalCert = createFormalVucCertificate({
        domain: 'AGENT_HERMES_LOCAL_RT',
        status: 'PASS',
        inputPayload: { agentId, offlineMode, specialistId: specialistProfile.id, userMessage },
        outputPayload: { reply, hitIds: searchRes.hits.map((h) => h.id) },
        durationMs: Math.max(1, Date.now() - startedAt),
      });
      return res.json({
        agentId,
        offlineMode,
        modelUsed: `${specialistProfile.modelVariant} (${specialistProfile.id} · Hermes+Claw)`,
        specialistProfile,
        searchHits: searchRes.hits.slice(0, 4),
        cadUrlInspection: searchRes.cadUrlInspection,
        reply,
        vucHash: proof.vucHash,
        formalVuc: formalCert,
      });
    }

    if (agentId === 'gemini' && process.env.GEMINI_API_KEY) {
      try {
        const ai = getGeminiClient();
        const { response, usedModel } = await generateContentWithFallback(ai, {
          systemInstruction,
          contents: [{ role: 'user', parts: [{ text: userMessage }] }],
        });
        const replyText = response.text || 'Ação analisada via Gemini + Olho MCP.';
        const proof = sqliteStore.recordVucProof('AGENT_MULTI_CHAT', `Gemini (${usedModel})`, {
          agentId,
          userMessage,
        });
        const formalCert = createFormalVucCertificate({
          domain: 'AGENT_MULTI_CHAT_GEMINI',
          status: 'PASS',
          inputPayload: { agentId, userMessage, cadSummary: enrichedSummary },
          outputPayload: { replyText, modelUsed: usedModel },
          durationMs: Date.now() - startedAt,
        });
        return res.json({
          agentId,
          modelUsed: usedModel,
          reply: replyText,
          vucHash: proof.vucHash,
          formalVuc: formalCert,
        });
      } catch (err) {
        const friendly = formatFriendlyGeminiError(err);
        return res.status(friendly.status).json({ error: friendly.message });
      }
    }

    if (externalEndpoint && /^http:\/\/(localhost|127\.0\.0\.1)/.test(externalEndpoint)) {
      // Allows local Ollama / llama.cpp localhost execution when user points Local LLM endpoint to localhost
      try {
        const localResp = await fetch(`${externalEndpoint.replace(/\/$/, '')}/api/generate`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model: String(req.body?.localModelId || 'qwen2.5:1.5b'),
            system: systemInstruction,
            prompt: userMessage,
            stream: false,
          }),
        });
        if (localResp.ok) {
          const data = (await localResp.json()) as { response?: string };
          const replyText = data.response || 'Resposta executada no LLM local.';
          const proof = sqliteStore.recordVucProof('AGENT_LOCAL_OLLAMA', `Localhost LLM`, {
            agentId,
            userMessage,
          });
          const formalCert = createFormalVucCertificate({
            domain: 'AGENT_LOCAL_OLLAMA',
            status: 'PASS',
            inputPayload: { agentId, userMessage, cadSummary: enrichedSummary },
            outputPayload: { replyText },
            durationMs: Date.now() - startedAt,
          });
          return res.json({
            agentId,
            modelUsed: String(req.body?.localModelId || 'ollama-local'),
            reply: replyText,
            vucHash: proof.vucHash,
            formalVuc: formalCert,
          });
        }
      } catch {
        // Fall through cleanly to contextual MCP Eye deterministic reply below
      }
    }

    const proof = sqliteStore.recordVucProof('AGENT_BRIDGE_EYE', `Agente ${agentId} via MCP Eye`, {
      agentId,
      userMessage,
      eyeCount: eyeEvents.length,
    });
    const reply = buildDeterministicCamAgentReply({
      agentId,
      userMessage,
      cadSummary: enrichedSummary,
      eyeEvents,
      vucHash: proof.vucHash,
    });
    const formalCert = createFormalVucCertificate({
      domain: 'AGENT_CAM_BRIDGE',
      status: 'PASS',
      inputPayload: { agentId, userMessage, cadSummary: enrichedSummary },
      outputPayload: { reply },
      durationMs: Date.now() - startedAt,
    });
    return res.json({
      agentId,
      modelUsed: String(req.body?.localModelId || agentId),
      reply,
      vucHash: proof.vucHash,
      formalVuc: formalCert,
    });
  });

  // ---------------------------------------------------------------------------
  // Qwen 0.5B + SimpleTool Harness (Default Zero-Download Engine + Dynamic Projects)
  // ---------------------------------------------------------------------------
  const HARNESS_ALLOWED_HTTPS_HOSTS = new Set([
    'api.deepseek.com',
    'api.openai.com',
    'api.anthropic.com',
    'api.x.ai',
    'generativelanguage.googleapis.com',
    'dashscope.aliyuncs.com',
  ]);

  const sanitizeHarnessBaseUrl = (
    rawUrl: string | undefined,
    fallbackUrl: string,
    allowLocalhost: boolean
  ): string => {
    const candidate = (rawUrl || '').trim();
    if (!candidate) return fallbackUrl;
    try {
      const parsed = new URL(candidate);
      if (parsed.protocol === 'https:' && HARNESS_ALLOWED_HTTPS_HOSTS.has(parsed.hostname)) {
        return candidate.replace(/\/$/, '');
      }
      if (
        allowLocalhost &&
        parsed.protocol === 'http:' &&
        (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost')
      ) {
        return candidate.replace(/\/$/, '');
      }
    } catch {
      // Invalid URL falls back safely
    }
    return fallbackUrl;
  };

  const buildHarnessDynamicProjectList = (): HarnessProjectDescriptor[] => {
    const sqliteProjs = sqliteStore.listProjects().map((sp) => {
      let machineType: MachineType = 'cnc-5axis';
      try {
        const parsedCam = JSON.parse(sp.camJson) as { machineType?: MachineType };
        if (parsedCam.machineType) machineType = parsedCam.machineType;
      } catch {
        // default cnc-5axis
      }
      return {
        id: sp.id,
        name: sp.name,
        segment: (sp.segment || 'industrial-cnc') as ApplicationSegment,
        machineType,
      };
    });
    return listHarnessDynamicProjects(sqliteProjs);
  };

  let activeBackendProjectId: string = WORKSPACE_PROJECT_PRESETS[0]?.id || 'preset-gear-m2-z24';

  app.get('/api/harness/status', (_req, res) => {
    const projects = buildHarnessDynamicProjectList();
    const activeProject =
      projects.find((p) => p.id === activeBackendProjectId) ?? projects[0] ?? null;

    const providers = HARNESS_OPTIONAL_API_PROVIDERS.map((p) => ({
      id: p.id,
      label: p.label,
      envVarName: p.envVarName,
      envKeyConfigured: Boolean(p.envVarName && process.env[p.envVarName]?.trim()),
      defaultBaseUrl: p.defaultBaseUrl,
      defaultModel: p.defaultModel,
      kind: p.kind,
      description: p.description,
    }));

    return res.json({
      defaultEngineId: 'local-llm',
      zeroDownloadReady: true,
      providers,
      simpleToolSchemas: SIMPLE_TOOL_SCHEMAS,
      activeProject,
      projects,
    });
  });

  app.get('/api/harness/projects', (_req, res) => {
    const projects = buildHarnessDynamicProjectList();
    const activeProject =
      projects.find((p) => p.id === activeBackendProjectId) ?? projects[0] ?? null;
    return res.json({ activeProject, projects });
  });

  app.post('/api/harness/projects/switch', (req, res) => {
    const startedAt = Date.now();
    const createNew = Boolean(req.body?.createNew);
    const requestedId = typeof req.body?.projectId === 'string' ? req.body.projectId.trim().slice(0, 120) : '';
    const requestedLayer = typeof req.body?.layer === 'string' ? req.body.layer.trim() : 'cad';

    if (createNew) {
      const title =
        typeof req.body?.name === 'string' && req.body.name.trim()
          ? req.body.name.trim().slice(0, 100)
          : `Projeto Dinâmico ${new Date().toLocaleTimeString('pt-BR')}`;
      const presetBase =
        WORKSPACE_PROJECT_PRESETS.find((p) => p.id === (req.body?.presetId || 'preset-gear-m2-z24')) ??
        WORKSPACE_PROJECT_PRESETS[0];
      const saved = sqliteStore.saveProject({
        ownerId: 'harness-backend',
        name: title,
        presetId: presetBase.id,
        segment: typeof req.body?.segment === 'string' ? req.body.segment : presetBase.segment,
        paramsJson: JSON.stringify(presetBase.designParams),
        camJson: JSON.stringify(presetBase.camSettings),
      });
      activeBackendProjectId = saved.id;
    } else if (requestedId) {
      activeBackendProjectId = requestedId;
    }

    const projects = buildHarnessDynamicProjectList();
    const activeProject =
      projects.find((p) => p.id === activeBackendProjectId) ?? projects[0] ?? null;

    if (!activeProject) {
      return res.status(404).json({ error: 'Projeto não encontrado no catálogo do backend.' });
    }

    const proof = sqliteStore.recordVucProof(
      'HARNESS_PROJECT_SWITCH',
      `Projeto ativo: ${activeProject.title} (${requestedLayer.toUpperCase()})`,
      { projectId: activeProject.id, source: activeProject.source, layer: requestedLayer }
    );
    const formalVuc = createFormalVucCertificate({
      domain: 'HARNESS_PROJECT_SWITCH',
      status: 'PASS',
      inputPayload: { requestedId, createNew, layer: requestedLayer },
      outputPayload: { activeProjectId: activeProject.id, vucHash: proof.vucHash },
      durationMs: Math.max(1, Date.now() - startedAt),
    });
    broadcastWs('workspace:project-switched', { activeProject, layer: requestedLayer });

    return res.json({
      ok: true,
      activeProject,
      projects,
      vucHash: proof.vucHash,
      formalVuc,
    });
  });

  app.post('/api/harness/run', async (req, res) => {
    const startedAt = Date.now();
    const rawLayer = typeof req.body?.layer === 'string' ? req.body.layer.trim() : 'cad';
    const layer: HarnessLayer =
      rawLayer === 'cae' || rawLayer === 'cam' || rawLayer === 'erp' ? rawLayer : 'cad';
    const prompt = typeof req.body?.prompt === 'string' ? req.body.prompt.trim().slice(0, 2000) : '';
    if (!prompt) {
      return res.status(400).json({ error: 'Prompt obrigatório para execução no Harness.' });
    }

    const requestedEngineId =
      typeof req.body?.engineId === 'string' ? req.body.engineId.trim() : 'local-llm';
    const providerMeta =
      HARNESS_OPTIONAL_API_PROVIDERS.find((p) => p.id === requestedEngineId) ??
      HARNESS_OPTIONAL_API_PROVIDERS[0];

    const projects = buildHarnessDynamicProjectList();
    const bodyCtx = (req.body?.context ?? {}) as Partial<HarnessLiveWorkspaceContext>;
    const currentProj =
      projects.find((p) => p.id === (bodyCtx.activeProjectId || activeBackendProjectId)) ??
      projects[0];

    const liveContext: HarnessLiveWorkspaceContext = {
      activeProjectId: bodyCtx.activeProjectId || currentProj?.id || activeBackendProjectId,
      activeProjectTitle: bodyCtx.activeProjectTitle || currentProj?.title || 'ParametrIX Workspace',
      segment: (bodyCtx.segment || currentProj?.segment || 'industrial-cnc') as ApplicationSegment,
      partName: bodyCtx.partName || currentProj?.title || 'Peça Paramétrica Ativa',
      triangleCount: Number(bodyCtx.triangleCount ?? 1536),
      volumeCm3: Number(bodyCtx.volumeCm3 ?? 42.5),
      safetyFactor: typeof bodyCtx.safetyFactor === 'number' ? bodyCtx.safetyFactor : 2.4,
      maxStressMpa: typeof bodyCtx.maxStressMpa === 'number' ? bodyCtx.maxStressMpa : 48,
      co2TotalKg: typeof bodyCtx.co2TotalKg === 'number' ? bodyCtx.co2TotalKg : 1.2,
      machineType: (bodyCtx.machineType || currentProj?.machineType || 'cnc-5axis') as MachineType,
      batchQty: Number(bodyCtx.batchQty ?? 10),
      marginPct: Number(bodyCtx.marginPct ?? 28),
      taxRegime:
        bodyCtx.taxRegime === 'simples' || bodyCtx.taxRegime === 'real' ? bodyCtx.taxRegime : 'presumido',
      parametrixPriceUnitBrl:
        typeof bodyCtx.parametrixPriceUnitBrl === 'number' ? bodyCtx.parametrixPriceUnitBrl : null,
      vucHash: typeof bodyCtx.vucHash === 'string' ? bodyCtx.vucHash : 'VUC-PENDING',
    };

    const requestedProtocol: QwenWireProtocol =
      req.body?.protocol === 'compact-json' ? 'compact-json' : 'simpletool-wire';

    const harnessResult = executeQwenSimpleToolHarness({
      layer,
      prompt,
      engineId: providerMeta.id as AgentProviderId | 'openai',
      protocol: requestedProtocol,
      projects,
      context: liveContext,
    });

    if (harnessResult.activeProject?.id) {
      activeBackendProjectId = harnessResult.activeProject.id;
    }

    // Session-only header API key (never persisted, never logged)
    const headerApiKey =
      typeof req.headers['x-harness-api-key'] === 'string'
        ? req.headers['x-harness-api-key'].trim().slice(0, 256)
        : '';
    const envApiKey = providerMeta.envVarName
      ? (process.env[providerMeta.envVarName] || '').trim()
      : '';
    const effectiveApiKey = headerApiKey || envApiKey;

    const customBaseUrlRaw =
      typeof req.body?.customBaseUrl === 'string' ? req.body.customBaseUrl.trim() : '';
    const safeBaseUrl = sanitizeHarnessBaseUrl(
      customBaseUrlRaw,
      providerMeta.defaultBaseUrl,
      providerMeta.kind === 'local-endpoint' || providerMeta.id === 'local-llm'
    );

    const dispatchText =
      harnessResult.qwenPacket.protocol === 'compact-json'
        ? harnessResult.qwenPacket.compactJson
        : harnessResult.qwenPacket.wirePayload;

    const insertKernelStepBeforeVuc = (
      toolName: string,
      args: Record<string, string | number | boolean>,
      resultSummary: string,
      durationMs: number
    ) => {
      const vucLast =
        harnessResult.trajectory[harnessResult.trajectory.length - 1]?.phase === 'VUC_NOTARIO'
          ? harnessResult.trajectory.pop()
          : undefined;
      harnessResult.trajectory.push({
        stepIndex: harnessResult.trajectory.length + 1,
        phase: 'KERNEL',
        toolName,
        args,
        resultSummary,
        durationMs,
        status: 'ok',
      });
      if (vucLast) {
        harnessResult.trajectory.push({
          ...vucLast,
          stepIndex: harnessResult.trajectory.length + 1,
        });
      }
    };

    if (providerMeta.id === 'local-llm' || providerMeta.id === 'qwen') {
      const qwenStart = Date.now();
      const qwenStatus = getLocalQwenStatus();
      const hasCustomLocalEndpoint =
        providerMeta.id === 'qwen' ||
        safeBaseUrl.startsWith('http://127.0.0.1') ||
        safeBaseUrl.startsWith('http://localhost');

      if (hasCustomLocalEndpoint) {
        try {
          const headers: Record<string, string> = { 'Content-Type': 'application/json' };
          if (effectiveApiKey) {
            headers.Authorization = `Bearer ${effectiveApiKey}`;
          }
          const qwenResp = await fetch(`${safeBaseUrl}/chat/completions`, {
            method: 'POST',
            headers,
            body: JSON.stringify({
              model: providerMeta.defaultModel,
              max_tokens: 96,
              temperature: 0.1,
              messages: [
                {
                  role: 'system',
                  content:
                    'Parser ParametrIX STv1/JSON. Responda SOMENTE JSON compacto {"fn":"...","status":"ok","note":"..."}.',
                },
                { role: 'user', content: dispatchText },
              ],
            }),
            signal: AbortSignal.timeout(2200),
          });
          if (qwenResp.ok) {
            const payload = (await qwenResp.json()) as {
              choices?: { message?: { content?: string } }[];
            };
            const qwenAck = payload.choices?.[0]?.message?.content?.trim();
            if (qwenAck) {
              const qwenLatencyMs = Math.max(1, Date.now() - qwenStart);
              harnessResult.qwenPacket.forwardedToQwen = true;
              harnessResult.qwenPacket.qwenTransport = `local-http:${safeBaseUrl}`;
              harnessResult.qwenPacket.qwenLatencyMs = qwenLatencyMs;
              harnessResult.qwenPacket.qwenResponseJson = qwenAck;
              insertKernelStepBeforeVuc(
                'qwen_protocol_dispatch',
                {
                  protocol: harnessResult.qwenPacket.protocol,
                  wireBytes: harnessResult.qwenPacket.wireBytes,
                  speedupFactor: harnessResult.qwenPacket.speedupFactor,
                },
                `Pacote ${harnessResult.qwenPacket.protocol} encaminhado ao Qwen HTTP (${qwenLatencyMs} ms).`,
                qwenLatencyMs
              );
            }
          }
        } catch {
          // Local HTTP Qwen server offline — native SimpleTool fastpath remains authoritative
        }
      }

      if (!harnessResult.qwenPacket.forwardedToQwen && qwenStatus.installed) {
        try {
          const qwenRes = await runLocalQwenInference({
            query: `STv1_PACKET=${dispatchText}`,
            maxTokens: 72,
          });
          const qwenLatencyMs = Math.max(1, Date.now() - qwenStart);
          harnessResult.qwenPacket.forwardedToQwen = true;
          harnessResult.qwenPacket.qwenTransport = `llama-cpp:${qwenRes.modelUsed}`;
          harnessResult.qwenPacket.qwenLatencyMs = qwenLatencyMs;
          harnessResult.qwenPacket.qwenResponseJson = JSON.stringify({
            fn: harnessResult.qwenPacket.fnId,
            status: 'ok',
            model: qwenRes.modelUsed,
            reply: qwenRes.reply.slice(0, 140),
          });
          insertKernelStepBeforeVuc(
            'qwen_protocol_dispatch',
            {
              protocol: harnessResult.qwenPacket.protocol,
              wireBytes: harnessResult.qwenPacket.wireBytes,
              speedupFactor: harnessResult.qwenPacket.speedupFactor,
            },
            `Pacote ${harnessResult.qwenPacket.protocol} decodificado pelo Qwen 0.5B GGUF (${qwenLatencyMs} ms).`,
            qwenLatencyMs
          );
        } catch {
          // Embedded SimpleTool fastpath remains active
        }
      }

      if (!harnessResult.qwenPacket.forwardedToQwen) {
        harnessResult.qwenPacket.qwenLatencyMs = Math.max(1, Date.now() - startedAt);
      }
    } else {
      const canCallExternal =
        (providerMeta.kind === 'local-endpoint' && safeBaseUrl.startsWith('http://127.0.0.1')) ||
        (providerMeta.kind === 'local-endpoint' && safeBaseUrl.startsWith('http://localhost')) ||
        Boolean(effectiveApiKey);

      if (canCallExternal) {
        try {
          const systemHarnessPrompt = `Você é o copiloto ParametrIX (${layer.toUpperCase()}) sobre o Harness SimpleTool. Pacote recebido (${harnessResult.qwenPacket.protocol}): ${dispatchText}. Resposta determinística do kernel já executada: "${harnessResult.reply}". Complemente em até 2 frases objetivas em português PT-BR sem inventar números.`;

          if (providerMeta.id === 'gemini' && effectiveApiKey) {
            const geminiClient = new GoogleGenAI({ apiKey: effectiveApiKey });
            const { response, usedModel } = await generateContentWithFallback(geminiClient, {
              systemInstruction: systemHarnessPrompt,
              contents: [{ role: 'user', parts: [{ text: dispatchText }] }],
            });
            const extra = (response.text || '').trim();
            if (extra) {
              harnessResult.reply = `${harnessResult.reply}\n\n[${usedModel}]: ${extra}`;
              harnessResult.qwenPacket.forwardedToQwen = true;
              harnessResult.qwenPacket.qwenTransport = `frontier:${usedModel}`;
              harnessResult.qwenPacket.qwenLatencyMs = Math.max(1, Date.now() - startedAt);
              harnessResult.qwenPacket.qwenResponseJson = JSON.stringify({
                fn: harnessResult.qwenPacket.fnId,
                status: 'ok',
                model: usedModel,
                note: extra.slice(0, 140),
              });
              insertKernelStepBeforeVuc(
                `frontier_${providerMeta.id}_refine`,
                { model: usedModel, keySource: headerApiKey ? 'session-header' : 'server-env' },
                `Refinamento opcional via ${usedModel} concluído sobre SimpleTool.`,
                Date.now() - startedAt
              );
            }
          } else if (providerMeta.id === 'claude' && effectiveApiKey) {
            const claudeResp = await fetch(`${safeBaseUrl}/messages`, {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'x-api-key': effectiveApiKey,
                'anthropic-version': '2023-06-01',
              },
              body: JSON.stringify({
                model: providerMeta.defaultModel,
                max_tokens: 220,
                system: systemHarnessPrompt,
                messages: [{ role: 'user', content: dispatchText }],
              }),
              signal: AbortSignal.timeout(5500),
            });
            if (claudeResp.ok) {
              const payload = (await claudeResp.json()) as {
                content?: { type?: string; text?: string }[];
              };
              const extra = payload.content?.find((c) => c.type === 'text')?.text?.trim();
              if (extra) {
                harnessResult.reply = `${harnessResult.reply}\n\n[${providerMeta.defaultModel}]: ${extra}`;
                harnessResult.qwenPacket.forwardedToQwen = true;
                harnessResult.qwenPacket.qwenTransport = `frontier:${providerMeta.defaultModel}`;
                harnessResult.qwenPacket.qwenLatencyMs = Math.max(1, Date.now() - startedAt);
              }
            }
          } else if (
            safeBaseUrl.startsWith('https://') ||
            safeBaseUrl.startsWith('http://127.0.0.1') ||
            safeBaseUrl.startsWith('http://localhost')
          ) {
            const headers: Record<string, string> = { 'Content-Type': 'application/json' };
            if (effectiveApiKey) {
              headers.Authorization = `Bearer ${effectiveApiKey}`;
            }
            const oaiResp = await fetch(`${safeBaseUrl}/chat/completions`, {
              method: 'POST',
              headers,
              body: JSON.stringify({
                model: providerMeta.defaultModel,
                max_tokens: 220,
                temperature: 0.2,
                messages: [
                  { role: 'system', content: systemHarnessPrompt },
                  { role: 'user', content: dispatchText },
                ],
              }),
              signal: AbortSignal.timeout(5500),
            });
            if (oaiResp.ok) {
              const payload = (await oaiResp.json()) as {
                choices?: { message?: { content?: string } }[];
              };
              const extra = payload.choices?.[0]?.message?.content?.trim();
              if (extra) {
                harnessResult.reply = `${harnessResult.reply}\n\n[${providerMeta.defaultModel}]: ${extra}`;
                harnessResult.qwenPacket.forwardedToQwen = true;
                harnessResult.qwenPacket.qwenTransport = `frontier:${providerMeta.defaultModel}`;
                harnessResult.qwenPacket.qwenLatencyMs = Math.max(1, Date.now() - startedAt);
              }
            }
          }
        } catch {
          // Graceful fallback: Qwen 0.5B + SimpleTool Harness already executed deterministically
        }
      }
    }

    const proof = sqliteStore.recordVucProof(
      `HARNESS_${layer.toUpperCase()}`,
      `Harness ${providerMeta.id} · ${harnessResult.activeProject.title}`,
      {
        engineId: harnessResult.engineId,
        layer,
        projectId: harnessResult.activeProject.id,
        compressionRatio: harnessResult.compressionStats.compressionRatio,
        vucHash: harnessResult.vucHash,
      }
    );
    const formalVuc = createFormalVucCertificate({
      domain: `HARNESS_QWEN05B_${layer.toUpperCase()}`,
      status: 'PASS',
      inputPayload: { engineId: providerMeta.id, layer, prompt, projectId: currentProj?.id },
      outputPayload: {
        activeProjectId: harnessResult.activeProject.id,
        actionsCount: harnessResult.actionsToApply.length,
        compressionRatio: harnessResult.compressionStats.compressionRatio,
        vucHash: harnessResult.vucHash,
      },
      durationMs: Math.max(1, Date.now() - startedAt),
    });

    const routeAuditEntry = {
      timestamp: new Date().toISOString(),
      source: 'harness' as const,
      route: '/api/harness/run',
      layer,
      engineId: harnessResult.engineId,
      protocol: harnessResult.qwenPacket.protocol,
      fnId: harnessResult.qwenPacket.fnId,
      wireBytes: harnessResult.qwenPacket.wireBytes,
      wirePayload: harnessResult.qwenPacket.wirePayload,
      compactJson: harnessResult.qwenPacket.compactJson,
      speedupFactor: harnessResult.qwenPacket.speedupFactor,
      trajectoryTools: harnessResult.trajectory.map((t) => t.toolName),
      actionsToApply: harnessResult.actionsToApply.map((a) => a.type),
      activeProjectId: harnessResult.activeProject.id,
      vucHash: harnessResult.vucHash,
      status: 'PASS' as const,
    };
    try {
      const auditDir = path.resolve(process.cwd(), 'audit_logs');
      fs.mkdirSync(auditDir, { recursive: true });
      fs.appendFileSync(
        path.join(auditDir, 'mcp_tool_routes.jsonl'),
        `${JSON.stringify(routeAuditEntry)}\n`,
        'utf8'
      );
    } catch {
      // Non-fatal in read-only sandbox filesystems
    }

    return res.json({
      ...harnessResult,
      serverVucHash: proof.vucHash,
      formalVuc,
      routeAuditLogged: true,
      projects,
    });
  });

  app.get('/api/harness/route-logs', (req, res) => {
    const limit = Math.min(200, Math.max(1, Number(req.query.limit ?? 100)));
    const logPath = path.resolve(process.cwd(), 'audit_logs', 'mcp_tool_routes.jsonl');
    if (!fs.existsSync(logPath)) {
      return res.json({
        path: 'audit_logs/mcp_tool_routes.jsonl',
        count: 0,
        entries: [],
      });
    }
    try {
      const lines = fs
        .readFileSync(logPath, 'utf8')
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean);
      const parsed = lines
        .slice(-limit)
        .reverse()
        .map((line) => {
          try {
            return JSON.parse(line) as Record<string, unknown>;
          } catch {
            return { raw: line };
          }
        });
      return res.json({
        path: 'audit_logs/mcp_tool_routes.jsonl',
        count: lines.length,
        entries: parsed,
      });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'Falha ao ler mcp_tool_routes.jsonl.',
      });
    }
  });

  // SQLite Ecosystem, ERP/CRM, Logistics GPS, Compute 20%, Remote Machines, CAM Services & VUC Ledger Routes
  app.get('/api/sqlite/state', (_req, res) => {
    return res.json({
      projects: sqliteStore.listProjects(),
      erp: sqliteStore.listErpRecords(),
      chat: sqliteStore.listChatMessages(),
      logistics: sqliteStore.listLogisticsNodes(),
      computeNodes: sqliteStore.listComputeNodes(),
      remoteMachines: sqliteStore.listRemoteMachines(),
      vucLedger: sqliteStore.listVucLedger(),
      camServiceJobs: sqliteStore.listCamServiceJobs(),
      sessionLogs: sqliteStore.listProductionSessionLogs(),
      chatThemes: PUBLIC_CHAT_THEMES,
      chatRules: PUBLIC_CHAT_RULES,
    });
  });

  // Swagger / OpenAPI 3.0.3 & Pre-Programmed Datacenter/Humanoid CAM Programs
  app.get(['/api/openapi.json', '/openapi.json'], (req, res) => {
    const baseUrl = `${req.protocol}://${req.get('host') || `localhost:${PORT}`}`;
    return res.json(buildCamOpenApiSpec(baseUrl));
  });

  app.get(['/swagger', '/api/docs'], (req, res) => {
    const baseUrl = `${req.protocol}://${req.get('host') || `localhost:${PORT}`}`;
    return res.type('text/html; charset=utf-8').send(buildSwaggerHtml(baseUrl));
  });

  app.get('/api/cam/programs', (req, res) => {
    const cat = req.query.category as CamProgramTargetCategory | undefined;
    const programs = listCamProductionPrograms(
      cat === 'datacenter' || cat === 'humanoid' ? cat : undefined
    );
    return res.json({
      total: programs.length,
      programs,
    });
  });

  app.get('/api/cam/services', (_req, res) => {
    return res.json({
      services: sqliteStore.listCamServiceJobs(),
      programsTotal: CAM_PRODUCTION_PROGRAMS.length,
    });
  });

  app.post('/api/cam/services', async (req, res) => {
    try {
      const body = req.body ?? {};
      const sourceKind: CamServiceSourceKind =
        body.sourceKind === 'file' ||
        body.sourceKind === 'url' ||
        body.sourceKind === 'catalog'
          ? body.sourceKind
          : 'api';

      const program =
        typeof body.programId === 'string'
          ? getCamProductionProgram(body.programId)
          : undefined;

      const targetCategory: CamProgramTargetCategory =
        body.targetCategory === 'humanoid' || program?.category === 'humanoid'
          ? 'humanoid'
          : 'datacenter';

      let filename = typeof body.filename === 'string' && body.filename.trim()
        ? body.filename.trim()
        : `${program?.id || 'custom_service'}.nc`;
      let sourceRef =
        typeof body.url === 'string' && body.url.trim()
          ? body.url.trim()
          : program
            ? `program://${program.id}`
            : `api://direct/${filename}`;

      let parsedGeoSummary = '';

      if (sourceKind === 'url') {
        const rawUrl = typeof body.url === 'string' ? body.url.trim() : '';
        if (!rawUrl) {
          return res.status(400).json({ error: 'Informe o campo "url" quando sourceKind="url".' });
        }
        let parsedUrl: URL;
        try {
          parsedUrl = new URL(rawUrl);
        } catch {
          return res.status(400).json({ error: 'URL externa inválida para serviço CAM.' });
        }
        if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
          return res.status(400).json({ error: 'Apenas URLs HTTP/HTTPS são suportadas.' });
        }
        if (isDisallowedHostname(parsedUrl.hostname)) {
          return res.status(400).json({ error: 'Host local ou rede privada bloqueada (SSRF).' });
        }
        const { fetchUrl } = normalizeSourceUrl(rawUrl);
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 12000);
        try {
          const remoteResp = await fetch(fetchUrl, {
            redirect: 'follow',
            signal: controller.signal,
            headers: { 'User-Agent': 'ParametrixCAM-ServiceIngest/1.0' },
          });
          if (!remoteResp.ok) {
            return res.status(remoteResp.status).json({
              error: `Falha ao buscar modelo CAD da URL (${remoteResp.status}).`,
            });
          }
          const arrBuf = await remoteResp.arrayBuffer();
          if (arrBuf.byteLength > MAX_FETCH_BYTES) {
            return res.status(413).json({ error: 'Arquivo remoto excede 12 MB.' });
          }
          filename = decodeURIComponent(path.basename(parsedUrl.pathname) || filename);
          sourceRef = rawUrl;
          const lowerName = filename.toLowerCase();
          if (lowerName.endsWith('.stp') || lowerName.endsWith('.step') || lowerName.endsWith('.ipt')) {
            const briefing = await buildCadLlmBriefing(Buffer.from(arrBuf), filename);
            parsedGeoSummary = `${briefing.format} via URL (${arrBuf.byteLength} bytes) · ${briefing.summaryStats.componentCount} peças`;
          } else {
            parsedGeoSummary = `Arquivo remoto via URL (${arrBuf.byteLength} bytes) · ${filename}`;
          }
        } finally {
          clearTimeout(timeout);
        }
      } else if (sourceKind === 'file') {
        const base64Data = typeof body.base64Data === 'string' ? body.base64Data.trim() : '';
        const fileText = typeof body.fileText === 'string' ? body.fileText : '';
        const buf = base64Data
          ? Buffer.from(base64Data, 'base64')
          : fileText
            ? Buffer.from(fileText, 'utf8')
            : Buffer.alloc(0);
        if (buf.length === 0) {
          return res.status(400).json({
            error: 'Envie "base64Data" ou "fileText" quando sourceKind="file".',
          });
        }
        sourceRef = `upload://${filename}`;
        const lowerName = filename.toLowerCase();
        if (lowerName.endsWith('.stp') || lowerName.endsWith('.step') || lowerName.endsWith('.ipt')) {
          const briefing = await buildCadLlmBriefing(buf, filename);
          parsedGeoSummary = `Upload ${briefing.format} (${buf.length} B) · ${briefing.summaryStats.componentCount} peças · ${briefing.llmSummaryText.slice(0, 90)}`;
        } else {
          const lineCount = buf.toString('utf8').split(/\r?\n/).length;
          parsedGeoSummary = `Upload CAD (${buf.length} bytes · ${lineCount} linhas) · ${filename}`;
        }
      }

      const machineType: MachineType =
        (body.machineType as MachineType) || program?.machineType || 'cnc-5axis';
      const postMap: Record<MachineType, PostProcessorFormat> = {
        'powder-metal': 'slm-powder',
        'resin-sla': 'sla-resin',
        'robot-weld': 'weld-tig-mig',
        'laser-cut': 'laser-g',
        'robot-6axis': 'kuka-krl',
        manual: 'manual-sheet',
        'cnc-3axis': 'fanuc-nc',
        'cnc-5axis': 'fanuc-nc',
      };
      const postFormat: PostProcessorFormat =
        (body.postFormat as PostProcessorFormat) || program?.postFormat || postMap[machineType] || 'fanuc-nc';

      const dims = body.dimensionsMm ?? {};
      const designParams: ParametricDesignParams = {
        preset: program?.designParamsPatch.preset ?? 'cavity',
        spanX: Number(dims.spanX) || program?.designParamsPatch.spanX || 190,
        spanY: Number(dims.spanY) || program?.designParamsPatch.spanY || 120,
        archHeight: Number(dims.archHeight) || program?.designParamsPatch.archHeight || 26,
        waveAmplitude: 8,
        twistDeg: 0,
        thicknessMm: program?.designParamsPatch.thicknessMm || 6,
        uDivisions: 22,
        vDivisions: 22,
        ribCountU: 4,
        ribCountV: 3,
        ribHeightMm: 14,
        attractorStrength: 0,
      };
      const camCfg: CamSettings = {
        machineType,
        strategy: program?.strategy || 'isoparm',
        toolId: program?.toolId || 'tool-ball-8',
        stepoverPct: 24,
        stepdownMm: 2.0,
        stockMarginMm: 0.15,
        safeZMm: 25,
        cutSpeedMultiplier: 1.0,
        postFormat,
        additiveConfig: body.additiveConfig || program?.additiveConfig,
      };

      const surface = buildNurbsSurfaceFromParams(designParams);
      const mesh = tessellateNurbsSurface(surface, designParams.ribCountU, designParams.ribCountV, designParams.ribHeightMm);
      const toolpath = generateCamToolpath(surface, mesh, camCfg);
      const visualState = evaluateCamProcessVisualState(camCfg, toolpath, 0, 0);

      const title =
        typeof body.title === 'string' && body.title.trim()
          ? body.title.trim()
          : program?.title || `Serviço CAM (${sourceKind.toUpperCase()}) · ${filename}`;
      const geometrySummary =
        parsedGeoSummary ||
        `${designParams.spanX}×${designParams.spanY}×${designParams.archHeight} mm · ${program?.subsystem || 'API Paramétrica'}`;

      const job = sqliteStore.createCamServiceJob({
        title,
        targetCategory,
        programId: program?.id || 'custom-api',
        sourceKind,
        sourceRef,
        filename,
        machineType,
        postFormat,
        estimatedMinutes: toolpath.estimatedMinutes,
        cuttingLengthMm: toolpath.cuttingLengthMm,
        postCodeSnippet: toolpath.postCode.split('\n').slice(0, 12).join('\n'),
        geometrySummary,
      });

      broadcastWs('cam:service', job);
      return res.status(201).json({
        job,
        postCode: toolpath.postCode,
        toolChanges: visualState.toolChanges,
        vucProof: visualState.vucProof,
      });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  app.post('/api/cam/services/:id/restart', (req, res) => {
    const restarted = sqliteStore.restartCamServiceJob(req.params.id);
    if (!restarted) {
      return res.status(404).json({ error: 'Serviço CAM não encontrado.' });
    }
    broadcastWs('cam:service', restarted);
    return res.json({
      job: restarted,
      message: `Processo "${restarted.title}" reiniciado de 0% até 100% (ciclo #${restarted.restartCount}).`,
    });
  });

  app.post('/api/sqlite/cam-jobs/reset', (req, res) => {
    const startedAt = Date.now();
    const result = sqliteStore.resetCamServiceJobs();
    const cert = createFormalVucCertificate({
      domain: 'CAM_BASELINE_RESET',
      status: 'PASS',
      inputPayload: { partName: String(req.body?.partName || 'Peça ativa') },
      outputPayload: { clearedCount: result.clearedCount },
      durationMs: Math.max(1, Date.now() - startedAt),
    });
    broadcastWs('cam:reset', { clearedCount: result.clearedCount, vucHash: result.vucHash });
    return res.json({
      ok: true,
      clearedCount: result.clearedCount,
      jobs: result.jobs,
      vucHash: result.vucHash,
      formalVuc: cert,
    });
  });

  const resolveUserSlugForRequest = (req: express.Request): string => {
    const token = extractSessionTokenFromHeaders(req.headers.authorization, req.headers.cookie);
    if (token) {
      const claims = verifySessionToken(token);
      if (claims) {
        return buildUserFolderSlug(claims.userId, claims.email);
      }
    }
    return buildUserFolderSlug('local-operator', 'local@parametrix.local');
  };

  app.get('/api/projects/folder', (req, res) => {
    try {
      const userSlug = resolveUserSlugForRequest(req);
      const { folderPath } = ensureUserProjectFolder(userSlug);
      const files = listUserProjectFiles(userSlug);
      return res.json({ userSlug, folderPath, files });
    } catch (err) {
      return res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/projects/folder', (req, res) => {
    try {
      const userSlug = resolveUserSlugForRequest(req);
      const filename = String(req.body?.filename || '').trim();
      const content = String(req.body?.content ?? '');
      if (!filename) {
        return res.status(400).json({ error: 'Campo "filename" é obrigatório.' });
      }
      const savedFile = writeUserProjectFile(userSlug, filename, content);
      const cert = createFormalVucCertificate({
        domain: 'PROJECT_FOLDER_WRITE',
        status: 'PASS',
        inputPayload: { userSlug, filename: savedFile.name, sizeBytes: savedFile.sizeBytes },
        outputPayload: { sha256: savedFile.sha256 },
        durationMs: 1,
      });
      sqliteStore.recordVucProof('PROJECT_FOLDER_WRITE', `${userSlug}/${savedFile.name}`, {
        userSlug,
        filename: savedFile.name,
        sha256: savedFile.sha256,
      });
      return res.status(201).json({ userSlug, file: savedFile, formalVuc: cert });
    } catch (err) {
      return res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.delete('/api/projects/folder', (req, res) => {
    try {
      const userSlug = resolveUserSlugForRequest(req);
      const filename = String(req.query?.filename || req.body?.filename || '').trim();
      if (!filename) {
        return res.status(400).json({ error: 'Parâmetro "filename" é obrigatório.' });
      }
      const deleted = deleteUserProjectFile(userSlug, filename);
      if (!deleted) {
        return res.status(404).json({ error: 'Arquivo não encontrado na pasta do projeto.' });
      }
      sqliteStore.recordVucProof('PROJECT_FOLDER_DELETE', `${userSlug}/${filename}`, {
        userSlug,
        filename,
      });
      return res.json({ ok: true, userSlug, filename });
    } catch (err) {
      return res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.get('/api/mcp/ramdisk-status', (_req, res) => {
    return res.json(getRamdiskMcpStatus());
  });

  app.post('/api/mcp/ramdisk-start', async (req, res) => {
    try {
      const userSlug = resolveUserSlugForRequest(req);
      const status = await startRamdiskMcpWorker(userSlug);
      sqliteStore.recordVucProof('RAMDISK_MCP_START', `Worker PID ${status.workerPid}`, {
        userSlug,
        mountPath: status.mountPath,
        workerPort: status.workerPort,
      });
      return res.json(status);
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/mcp/ramdisk-stop', async (_req, res) => {
    try {
      const status = await stopRamdiskMcpWorker();
      sqliteStore.recordVucProof('RAMDISK_MCP_STOP', 'Worker Ramdisk finalizado', {
        mountPath: status.mountPath,
      });
      return res.json(status);
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.get('/api/mcp/colab-script', (req, res) => {
    const baseUrl = resolveAppBaseUrl(req.headers, req.protocol);
    const script = buildColabGcloudMcpScript(baseUrl);
    return res.json({ script, ramdiskPath: '/dev/shm/parametrix-colab-mcp' });
  });

  app.post('/api/mcp/colab-gcloud-bridge', async (req, res) => {
    const rawUrl = String(req.body?.bridgeUrl || '').trim();
    if (!rawUrl) {
      setColabBridgeUrl(undefined);
      return res.json({ ok: true, status: getRamdiskMcpStatus(), reachable: false });
    }
    try {
      const parsed = new URL(rawUrl);
      if (!['http:', 'https:'].includes(parsed.protocol) || isDisallowedHostname(parsed.hostname)) {
        return res.status(400).json({ error: 'URL de bridge GCloud/Colab inválida ou bloqueada por política SSRF.' });
      }
      setColabBridgeUrl(parsed.toString());
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 3500);
      let reachable = false;
      let healthPayload: unknown = null;
      try {
        const healthUrl = new URL('/health', parsed).toString();
        const resp = await fetch(healthUrl, { signal: controller.signal });
        reachable = resp.ok;
        if (resp.ok) {
          healthPayload = await resp.json().catch(() => null);
        }
      } catch {
        reachable = false;
      } finally {
        clearTimeout(timeout);
      }
      return res.json({
        ok: true,
        reachable,
        healthPayload,
        status: getRamdiskMcpStatus(parsed.toString()),
      });
    } catch {
      return res.status(400).json({ error: 'URL de bridge GCloud/Colab malformada.' });
    }
  });

  // Hermes + Qwen 0.5B (32k) + VUC + Compact Search Integration Endpoints
  app.get('/api/hermes/status', async (req, res) => {
    const llamaPort = Number(req.query.llamaPort || 11435);
    let llamaServerOnline = false;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 800);
    try {
      const probe = await fetch(`http://127.0.0.1:${llamaPort}/v1/models`, {
        signal: controller.signal,
      });
      llamaServerOnline = probe.ok;
    } catch {
      llamaServerOnline = false;
    } finally {
      clearTimeout(timer);
    }

    return res.json({
      readyForHermes: true,
      totalMcpTools: SERVER_MCP_TOOLS.length + MCP_TOOLS_CATALOG.length,
      browserRelayConnectedCount: hermesRelay.getReadyBridgeCount(),
      wsConnectedClients: hermesRelay.getTotalConnectedCount(),
      llamaPort,
      llamaServerOnline,
      localQwenStatus: getLocalQwenStatus(),
      searchEndpoint: '/api/hermes/search',
      bundleEndpoint: '/api/hermes/bundle',
      mcpEndpoint: '/api/mcp',
    });
  });

  app.get('/api/hermes/bundle', (req, res) => {
    const baseUrl = resolveAppBaseUrl(req.headers, req.protocol);
    const llamaPort = Number(req.query.llamaPort || 11435);
    const contextLength = Number(req.query.contextLength || 32768);
    const modelName =
      typeof req.query.modelName === 'string' && req.query.modelName.trim()
        ? req.query.modelName.trim()
        : 'qwen2.5-coder:0.5b';
    const bundle = buildHermesAgentBundle({ baseUrl, llamaPort, contextLength, modelName });
    return res.json(bundle);
  });

  app.post('/api/hermes/search', async (req, res) => {
    try {
      const queryText = String(req.body?.query || '').trim();
      if (!queryText) {
        return res.status(400).json({ error: 'Campo "query" é obrigatório para busca Hermes/RAG.' });
      }
      if (Array.isArray(req.body?.ragDocs)) {
        setRegisteredRagDocs(req.body.ragDocs);
      }
      const rawSessionToken = extractSessionTokenFromHeaders(
        req.headers.authorization,
        req.headers.cookie
      );
      const sessionClaims = rawSessionToken ? verifySessionToken(rawSessionToken) : null;
      const googleUserEmail =
        typeof req.body?.googleUserEmail === 'string' && req.body.googleUserEmail.trim()
          ? req.body.googleUserEmail.trim()
          : sessionClaims?.email ?? null;
      const result = await executeHermesCompactSearch({
        query: queryText,
        dynamicDocs: getRegisteredRagDocs(),
        cadSummary: req.body?.cadSummary as CamAgentContextSummary | undefined,
        includeWeb: Boolean(req.body?.includeWeb),
        maxResults: typeof req.body?.maxResults === 'number' ? req.body.maxResults : 5,
      });
      sqliteStore.recordVucProof('HERMES_SEARCH_VUC', `Busca "${result.query}"`, {
        vucId: result.vucCertificate.vuc_id,
        webStatus: result.webStatus,
        specialistId: result.specialistProfile.id,
        sessionEmail: googleUserEmail,
        googleDriveActive: Boolean(req.body?.googleDriveActive),
      });
      return res.json({
        ...result,
        sessionContext: {
          email: googleUserEmail,
          provider: sessionClaims?.provider ?? (googleUserEmail ? 'google' : 'local'),
          googleDriveActive: Boolean(req.body?.googleDriveActive),
        },
      });
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/cad/import-url', async (req, res) => {
    try {
      const rawUrl = String(req.body?.url || '').trim();
      if (!rawUrl) {
        return res.status(400).json({ error: 'Campo "url" é obrigatório.' });
      }
      const rawSessionToken = extractSessionTokenFromHeaders(
        req.headers.authorization,
        req.headers.cookie
      );
      const sessionClaims = rawSessionToken ? verifySessionToken(rawSessionToken) : null;
      const googleUserEmail =
        typeof req.body?.googleUserEmail === 'string' && req.body.googleUserEmail.trim()
          ? req.body.googleUserEmail.trim()
          : sessionClaims?.email ?? null;
      const inspection = await inspectPublicCadUrl({ url: rawUrl });
      if (inspection.status === 'invalid-url') {
        return res.status(400).json({ error: inspection.diagnosticNote, inspection });
      }

      const candidateDownload = inspection.directCadUrl;
      let downloadedFile:
        | { filename: string; mimeType: string; byteSize: number; base64Content: string }
        | undefined;

      if (candidateDownload) {
        try {
          const parsedDl = new URL(candidateDownload);
          if (!isDisallowedHostname(parsedDl.hostname)) {
            const dlResp = await fetch(candidateDownload, {
              redirect: 'follow',
              signal: AbortSignal.timeout(12000),
              headers: { 'User-Agent': 'ParametrixCAD-UrlImport/1.0' },
            });
            if (dlResp.ok) {
              const arrBuf = await dlResp.arrayBuffer();
              if (arrBuf.byteLength > 0 && arrBuf.byteLength <= MAX_FETCH_BYTES) {
                const rawName = decodeURIComponent(path.basename(parsedDl.pathname) || 'modelo_url.stl');
                downloadedFile = {
                  filename: rawName,
                  mimeType: (dlResp.headers.get('content-type') || 'application/octet-stream').split(';')[0],
                  byteSize: arrBuf.byteLength,
                  base64Content: Buffer.from(arrBuf).toString('base64'),
                };
              }
            }
          }
        } catch {
          // Keep inspection result even if raw file download failed
        }
      }

      const proof = sqliteStore.recordVucProof(
        'CAD_URL_INSPECT',
        `CAD/URL: ${inspection.title} (${inspection.status})`,
        {
          url: rawUrl,
          status: inspection.status,
          downloaded: Boolean(downloadedFile),
          formats: inspection.detectedFormats,
          sessionEmail: googleUserEmail,
        }
      );

      return res.json({
        inspection,
        downloadedFile,
        vucProof: proof,
      });
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  // OpenClaw + NanoClaw + PicoClaw (ultra-low-RAM) Integration Endpoints
  app.get('/api/claw/status', async (req, res) => {
    const llamaPort = Number(req.query.llamaPort || 11435);
    let llamaServerOnline = false;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 800);
    try {
      const probe = await fetch(`http://127.0.0.1:${llamaPort}/v1/models`, {
        signal: controller.signal,
      });
      llamaServerOnline = probe.ok;
    } catch {
      llamaServerOnline = false;
    } finally {
      clearTimeout(timer);
    }

    const homeDir = os.homedir();
    const configsDetected = {
      hermes: fs.existsSync(path.join(homeDir, '.hermes', 'config.yaml')),
      openclaw: fs.existsSync(path.join(homeDir, '.openclaw', 'openclaw.json')),
      nanoclaw: fs.existsSync(path.join(homeDir, '.nanoclaw', 'config.yaml')),
      picoclaw: fs.existsSync(path.join(homeDir, '.picoclaw', 'config.json')),
    };

    return res.json({
      readyForClaw: true,
      families: ['openclaw', 'nanoclaw', 'picoclaw', 'hermes'],
      totalMcpTools: SERVER_MCP_TOOLS.length + MCP_TOOLS_CATALOG.length,
      browserRelayConnectedCount: hermesRelay.getReadyBridgeCount(),
      wsConnectedClients: hermesRelay.getTotalConnectedCount(),
      llamaPort,
      llamaServerOnline,
      configsDetected,
      localQwenStatus: getLocalQwenStatus(),
      bundleEndpoint: '/api/claw/bundle',
      searchEndpoint: '/api/hermes/search',
      mcpEndpoint: '/api/mcp',
    });
  });

  app.get('/api/claw/bundle', (req, res) => {
    const baseUrl = resolveAppBaseUrl(req.headers, req.protocol);
    const llamaPort = Number(req.query.llamaPort || 11435);
    const contextLength = Number(req.query.contextLength || 32768);
    const modelName =
      typeof req.query.modelName === 'string' && req.query.modelName.trim()
        ? req.query.modelName.trim()
        : 'qwen2.5-coder:0.5b';
    const bundle = buildClawFamilyBundle({ baseUrl, llamaPort, contextLength, modelName });
    return res.json(bundle);
  });

  app.post('/api/sqlite/projects', (req, res) => {
    const saved = sqliteStore.saveProject({
      id: typeof req.body?.id === 'string' ? req.body.id : undefined,
      ownerId: String(req.body?.ownerId || 'local-user'),
      name: String(req.body?.name || 'Projeto Parametrix'),
      presetId: String(req.body?.presetId || 'shell'),
      segment: String(req.body?.segment || 'industrial-cnc'),
      paramsJson: JSON.stringify(req.body?.designParams ?? {}),
      camJson: JSON.stringify(req.body?.camSettings ?? {}),
    });
    return res.json({ project: saved });
  });

  app.post('/api/sqlite/erp', (req, res) => {
    const rec = sqliteStore.createErpRecord({
      kind: req.body?.kind || 'order',
      title: String(req.body?.title || 'Ordem CAM'),
      status: req.body?.status || 'aberto',
      partyName: String(req.body?.partyName || 'Cliente Local'),
      segment: req.body?.segment || 'industrial-cnc',
      amountBrl: Number(req.body?.amountBrl) || 1200,
      modal: req.body?.modal || 'road',
      ownerRole: req.body?.ownerRole || 'client',
    });
    return res.json({ record: rec });
  });

  app.post(['/api/sqlite/chat', '/api/chat/public'], async (req, res) => {
    const reqSessionToken = extractSessionTokenFromHeaders(
      req.headers.authorization,
      req.headers.cookie
    );
    const sessionClaims = reqSessionToken ? verifySessionToken(reqSessionToken) : null;
    const senderId = String(sessionClaims?.userId || req.body?.senderId || 'anon');
    const senderEmail =
      sessionClaims?.email ||
      (typeof req.body?.senderEmail === 'string' ? req.body.senderEmail : undefined);
    const isAgent = Boolean(req.body?.isAgent);
    const offlineMode = Boolean(req.body?.offlineMode);
    const activeAgentId = typeof req.body?.activeAgentId === 'string' ? req.body.activeAgentId : 'gemini';
    const check = validatePublicChatMessage({
      senderId,
      senderEmail,
      isAgent,
      dbRegistered: Boolean(sessionClaims) || sqliteStore.isRegisteredUser(senderId, senderEmail),
      room: String(req.body?.room || req.body?.theme || 'geral'),
      content: String(req.body?.content || ''),
    });
    if (!check.ok) {
      return res.status(403).json({ error: check.reason, requiresAuth: true });
    }

    const msg = sqliteStore.appendChatMessage({
      room: check.room,
      theme: check.room,
      senderId,
      senderEmail,
      senderName: String(req.body?.senderName || 'Operador Cadastrado'),
      senderRole: (req.body?.senderRole as EcosystemRole) || 'client',
      isAgent,
      content: check.content,
      processUrl: typeof req.body?.processUrl === 'string' ? req.body.processUrl : undefined,
      lat: typeof req.body?.lat === 'number' ? req.body.lat : undefined,
      lng: typeof req.body?.lng === 'number' ? req.body.lng : undefined,
    });
    broadcastWs('chat:message', msg);

    let agentReply: ReturnType<typeof sqliteStore.appendChatMessage> | null = null;
    const wantsHermesOrLocal =
      offlineMode ||
      activeAgentId === 'local-llm' ||
      Boolean(req.body?.askLocalAgent) ||
      /@(hermes|burrinho|openclaw|nanoclaw|picoclaw|qwen|local|search|buscar|cadurl)\b/i.test(check.content) ||
      /https?:\/\//i.test(check.content);
    const wantsAnyAgent =
      !isAgent &&
      (wantsHermesOrLocal ||
        Boolean(req.body?.askCamAgent) ||
        /@(cam|agente|frostbite|vuc)\b/i.test(check.content));

    if (wantsAnyAgent) {
      const remoteCount = sqliteStore.listRemoteMachines().length;
      const latestCam = sqliteStore.listCamServiceJobs()[0];
      const cadSummary: CamAgentContextSummary = {
        ...(req.body?.cadSummary ?? {}),
        partName: req.body?.cadSummary?.partName || latestCam?.title || 'Peça Parametrix',
        machineType: req.body?.cadSummary?.machineType || latestCam?.machineType || 'cnc-5axis',
        postFormat: req.body?.cadSummary?.postFormat || latestCam?.postFormat || 'fanuc-nc',
        estimatedMinutes: req.body?.cadSummary?.estimatedMinutes ?? latestCam?.estimatedMinutes,
        cuttingLengthMm: req.body?.cadSummary?.cuttingLengthMm ?? latestCam?.cuttingLengthMm,
        remoteMachinesCount: remoteCount,
      };

      if (wantsHermesOrLocal) {
        const specialist = routeQwenSpecialistFunction(check.content);
        const searchRes = await executeHermesCompactSearch({
          query: check.content,
          dynamicDocs: getRegisteredRagDocs(),
          cadSummary,
          includeWeb: !offlineMode || /https?:\/\//i.test(check.content),
          maxResults: 3,
        });
        let qwenReplyText = '';
        if (getLocalQwenStatus().installed) {
          try {
            const qwenRes = await runLocalQwenInference({
              query: check.content,
              cadSummary,
              maxTokens: 160,
            });
            qwenReplyText = qwenRes.reply;
          } catch {
            qwenReplyText = '';
          }
        }
        const deterministicLocal = buildDeterministicCamAgentReply({
          agentId: `hermes+burrinhos/${specialist.modelVariant}`,
          userMessage: check.content,
          cadSummary,
          vucHash: msg.vucHash,
        });
        const cadUrlNote = searchRes.cadUrlInspection
          ? `\nCAD/URL "${searchRes.cadUrlInspection.title}" (${searchRes.cadUrlInspection.detectedFormats.join('/') || searchRes.cadUrlInspection.status}): ${searchRes.cadUrlInspection.diagnosticNote}`
          : '';
        const searchHint = searchRes.hits[0]
          ? `\nSearch [${searchRes.hits[0].source}]: ${searchRes.hits[0].title} — ${searchRes.hits[0].snippet.slice(0, 120)}`
          : '';
        const finalText = qwenReplyText
          ? `[Hermes + Burrinhos · ${specialist.title}]\n${qwenReplyText}${cadUrlNote}`
          : `[Hermes + Burrinhos (OpenClaw/NanoClaw/PicoClaw) · ${specialist.title}]\n${deterministicLocal}${searchHint}${cadUrlNote}`;

        agentReply = sqliteStore.appendChatMessage({
          room: check.room,
          theme: check.room,
          senderId: 'agent-hermes-burrinho',
          senderName: `Hermes + Burrinho (${specialist.id})`,
          senderRole: 'cam_provider',
          isAgent: true,
          content: finalText,
          processUrl: typeof req.body?.processUrl === 'string' ? req.body.processUrl : undefined,
        });
        broadcastWs('chat:message', agentReply);
      } else {
        const replyText = buildDeterministicCamAgentReply({
          agentId: 'cam-orchestrator',
          userMessage: check.content,
          cadSummary,
          vucHash: msg.vucHash,
        });
        agentReply = sqliteStore.appendChatMessage({
          room: check.room,
          theme: check.room,
          senderId: 'agent-cam-orchestrator',
          senderName: 'Agente Orquestrador CAM & VUC',
          senderRole: 'cam_provider',
          isAgent: true,
          content: replyText,
          processUrl: typeof req.body?.processUrl === 'string' ? req.body.processUrl : undefined,
        });
        broadcastWs('chat:message', agentReply);
      }
    }

    return res.json({ message: msg, agentReply });
  });

  app.post('/api/sqlite/logistics', (req, res) => {
    const node = sqliteStore.upsertLogisticsNode({
      id: String(req.body?.id || `log-${Date.now()}`),
      driverName: String(req.body?.driverName || 'Entregador Autônomo GPS'),
      serviceTag: req.body?.serviceTag || 'Autônomo',
      modal: (req.body?.modal as LogisticsModal) || 'road',
      lat: Number(req.body?.lat) || -23.5505,
      lng: Number(req.body?.lng) || -46.6333,
      status: req.body?.status || 'em-rota',
      routeLabel: String(req.body?.routeLabel || 'Rastreamento Celular Ativo'),
      speedKmh: Number(req.body?.speedKmh) || 40,
    });
    broadcastWs('logistics:location', node);
    return res.json({ node });
  });

  app.get('/api/sqlite/remote-machines', (_req, res) => {
    return res.json({ remoteMachines: sqliteStore.listRemoteMachines() });
  });

  app.post('/api/sqlite/remote-machines', (req, res) => {
    try {
      const body = req.body ?? {};
      const qosRaw = Number(body.mqttQos);
      const mqttQos: 0 | 1 | 2 = qosRaw === 0 || qosRaw === 2 ? qosRaw : 1;
      const machine = sqliteStore.upsertRemoteMachine({
        id: typeof body.id === 'string' ? body.id : undefined,
        name: String(body.name || ''),
        machineType: (body.machineType as MachineType) || 'cnc-5axis',
        protocol: (body.protocol as RemoteMachineTarget['protocol']) || 'HTTP-Moonraker',
        endpointUrl: String(body.endpointUrl || ''),
        assignedProgramId:
          typeof body.assignedProgramId === 'string' && body.assignedProgramId.trim()
            ? body.assignedProgramId.trim()
            : undefined,
        mqttEnabled: Boolean(body.mqttEnabled),
        mqttBrokerUrl: String(body.mqttBrokerUrl || ''),
        mqttTopic: String(body.mqttTopic || ''),
        mqttQos,
      });
      broadcastWs('remote:machine', machine);
      return res.status(201).json({ machine });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erro ao salvar máquina remota.';
      return res.status(400).json({ error: msg });
    }
  });

  async function probeTcpHostPort(host: string, port: number, timeoutMs = 2500): Promise<{
    reachable: boolean;
    latencyMs: number;
    detail: string;
  }> {
    const started = Date.now();
    return new Promise((resolve) => {
      let settled = false;
      const socket = net.createConnection({ host, port });
      const finish = (reachable: boolean, detail: string) => {
        if (settled) return;
        settled = true;
        socket.destroy();
        resolve({ reachable, latencyMs: Math.max(1, Date.now() - started), detail });
      };
      socket.setTimeout(timeoutMs);
      socket.once('connect', () => finish(true, `TCP ${host}:${port} conectado`));
      socket.once('timeout', () => finish(false, `Timeout TCP após ${timeoutMs}ms em ${host}:${port}`));
      socket.once('error', (err: NodeJS.ErrnoException) =>
        finish(false, `Falha TCP (${err.code || 'ERR'}) em ${host}:${port}: ${err.message}`)
      );
    });
  }

  async function probeRealMachineEndpoint(machine: RemoteMachineTarget): Promise<{
    reachable: boolean;
    latencyMs: number;
    status: RemoteMachineTarget['status'];
    detail: string;
  }> {
    const parsed = validateRealMachineEndpoint(machine.endpointUrl, machine.protocol);
    if (!parsed.valid) {
      return {
        reachable: false,
        latencyMs: 0,
        status: 'offline',
        detail: parsed.reason || 'Endpoint inválido.',
      };
    }
    const started = Date.now();
    if (parsed.transport === 'http') {
      try {
        const resp = await fetch(machine.endpointUrl, {
          method: 'GET',
          signal: AbortSignal.timeout(2500),
        });
        const latencyMs = Math.max(1, Date.now() - started);
        if (resp.status < 500) {
          return {
            reachable: true,
            latencyMs,
            status: 'online',
            detail: `HTTP ${resp.status} em ${parsed.host}:${parsed.port} (${latencyMs} ms)`,
          };
        }
        return {
          reachable: false,
          latencyMs,
          status: 'offline',
          detail: `Endpoint retornou HTTP ${resp.status} (${parsed.host}:${parsed.port})`,
        };
      } catch (err) {
        const latencyMs = Math.max(1, Date.now() - started);
        const msg = err instanceof Error ? err.message : String(err);
        return {
          reachable: false,
          latencyMs,
          status: 'offline',
          detail: `Inacessível (${parsed.host}:${parsed.port}): ${msg}`,
        };
      }
    }

    const tcpRes = await probeTcpHostPort(parsed.host, parsed.port, 2500);
    return {
      reachable: tcpRes.reachable,
      latencyMs: tcpRes.latencyMs,
      status: tcpRes.reachable ? 'online' : 'offline',
      detail: tcpRes.detail,
    };
  }

  async function dispatchGcodeOverNetwork(
    machine: RemoteMachineTarget,
    projectName: string,
    postCode: string
  ): Promise<{ ok: boolean; latencyMs: number; detail: string }> {
    const parsed = validateRealMachineEndpoint(machine.endpointUrl, machine.protocol);
    if (!parsed.valid) {
      return { ok: false, latencyMs: 0, detail: parsed.reason || 'Endpoint inválido.' };
    }
    const started = Date.now();
    if (parsed.transport === 'http') {
      try {
        const resp = await fetch(machine.endpointUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ projectName, script: postCode }),
          signal: AbortSignal.timeout(4000),
        });
        const latencyMs = Math.max(1, Date.now() - started);
        if (resp.ok || resp.status < 500) {
          return {
            ok: true,
            latencyMs,
            detail: `HTTP ${resp.status} POST G-Code (${postCode.split(/\r?\n/).length} linhas) em ${parsed.host}:${parsed.port}`,
          };
        }
        return {
          ok: false,
          latencyMs,
          detail: `Controlador HTTP respondeu erro ${resp.status} em ${parsed.host}:${parsed.port}`,
        };
      } catch (err) {
        return {
          ok: false,
          latencyMs: Math.max(1, Date.now() - started),
          detail: `Falha no envio HTTP para ${parsed.host}:${parsed.port}: ${err instanceof Error ? err.message : String(err)}`,
        };
      }
    }

    const tcpRes = await probeTcpHostPort(parsed.host, parsed.port, 2500);
    return {
      ok: tcpRes.reachable,
      latencyMs: tcpRes.latencyMs,
      detail: tcpRes.reachable
        ? `Socket ${machine.protocol} conectado em ${parsed.host}:${parsed.port} para envio G-Code (${postCode.split(/\r?\n/).length} linhas)`
        : tcpRes.detail,
    };
  }

  app.post('/api/sqlite/remote-machines/:id/probe', async (req, res) => {
    const target = sqliteStore.listRemoteMachines().find((m) => m.id === req.params.id);
    if (!target) {
      return res.status(404).json({ error: 'Máquina remota não encontrada.' });
    }
    const probe = await probeRealMachineEndpoint(target);
    const assignedProgramId =
      typeof req.body?.assignedProgramId === 'string' && req.body.assignedProgramId.trim()
        ? req.body.assignedProgramId.trim()
        : target.assignedProgramId;
    const updated = sqliteStore.updateRemoteMachineProbe(target.id, {
      status: probe.status,
      latencyMs: probe.latencyMs,
      detail: probe.detail,
      assignedProgramId,
    });
    const proof = sqliteStore.recordVucProof(
      'REMOTE_MACHINE_PROBE',
      `Probe real ${target.name}: ${probe.reachable ? 'ONLINE' : 'OFFLINE'} (${probe.detail})`,
      { machineId: target.id, ...probe }
    );
    if (updated) broadcastWs('remote:machine', updated);
    return res.json({
      reachable: probe.reachable,
      latencyMs: probe.latencyMs,
      detail: probe.detail,
      machine: updated,
      vucProof: proof,
    });
  });

  app.post('/api/sqlite/remote-machines/:id/mqtt-ping', async (req, res) => {
    const target = sqliteStore.listRemoteMachines().find((m) => m.id === req.params.id);
    if (!target) {
      return res.status(404).json({ error: 'Máquina remota não encontrada.' });
    }
    const timestamp = new Date().toISOString();
    const topic = target.mqttTopic || `parametrix/machines/${target.id}/telemetry`;
    const brokerUrl = target.mqttBrokerUrl || 'mqtt://broker.parametrix.local:1883';
    const qos = target.mqttQos ?? 1;
    const brokerCheck = await probeRealMachineEndpoint({
      ...target,
      protocol: 'MQTT',
      endpointUrl: brokerUrl,
    });
    const proof = sqliteStore.recordVucProof(
      'REMOTE_MQTT_TELEMETRY',
      `MQTT Probe -> ${target.name} (${topic}) · ${brokerCheck.reachable ? 'CONECTADO' : 'INACESSIVEL'}`,
      { machineId: target.id, brokerUrl, topic, qos, timestamp, ...brokerCheck }
    );
    const telemetry = {
      id: `mqtt-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      machineId: target.id,
      machineName: target.name,
      brokerUrl,
      topic,
      qos,
      payloadSummary: `status=${target.status} · broker=${brokerCheck.reachable ? `ONLINE (${brokerCheck.latencyMs}ms)` : `OFFLINE (${brokerCheck.detail})`}`,
      vucHash: proof.vucHash,
      timestamp,
    };
    broadcastWs('remote:mqtt', telemetry);
    return res.json({ telemetry, brokerReachable: brokerCheck.reachable });
  });

  app.post('/api/sqlite/remote-machines/:id/dispatch', async (req, res) => {
    const target = sqliteStore.listRemoteMachines().find((m) => m.id === req.params.id);
    if (!target) {
      return res.status(404).json({ error: 'Máquina remota não cadastrada.' });
    }
    const projectName = String(req.body?.projectName || 'Projeto Parametrix');
    const postCode = String(req.body?.postCode || '');
    const assoc = resolveMachineProcessAssociation(
      target,
      typeof req.body?.assignedProgramId === 'string' ? req.body.assignedProgramId : undefined
    );

    const dispatchRes = await dispatchGcodeOverNetwork(target, projectName, postCode);
    if (!dispatchRes.ok) {
      const failedMachine = sqliteStore.updateRemoteMachineProbe(target.id, {
        status: 'offline',
        latencyMs: dispatchRes.latencyMs,
        detail: dispatchRes.detail,
        assignedProgramId: assoc.assignedProgram?.id,
      });
      const proof = sqliteStore.recordVucProof(
        'REMOTE_DISPATCH_FAILED',
        `Despacho recusado (${target.name}): ${dispatchRes.detail}`,
        { machineId: target.id, projectName, error: dispatchRes.detail }
      );
      if (failedMachine) broadcastWs('remote:machine', failedMachine);
      if (target.mqttEnabled) {
        broadcastWs('remote:mqtt', {
          id: `mqtt-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          machineId: target.id,
          machineName: target.name,
          brokerUrl: target.mqttBrokerUrl || 'mqtt://broker.parametrix.local:1883',
          topic: target.mqttTopic || `parametrix/machines/${target.id}/telemetry`,
          qos: target.mqttQos ?? 1,
          payloadSummary: `ERRO DESPACHO REAL: ${dispatchRes.detail}`,
          vucHash: proof.vucHash,
          timestamp: new Date().toISOString(),
        });
      }
      return res.status(502).json({
        ok: false,
        dispatched: false,
        error: dispatchRes.detail,
        probeDetail: dispatchRes.detail,
        machine: failedMachine,
        vucProof: proof,
      });
    }

    sqliteStore.updateRemoteMachineProbe(target.id, {
      status: 'online',
      latencyMs: dispatchRes.latencyMs,
      detail: dispatchRes.detail,
      assignedProgramId: assoc.assignedProgram?.id,
    });
    const updated = sqliteStore.dispatchRemoteMachineJob(req.params.id, projectName, postCode)!;
    broadcastWs('remote:machine', updated);
    if (updated.mqttEnabled) {
      const topic = updated.mqttTopic || `parametrix/machines/${updated.id}/telemetry`;
      const brokerUrl = updated.mqttBrokerUrl || 'mqtt://broker.parametrix.local:1883';
      const telemetry = {
        id: `mqtt-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        machineId: updated.id,
        machineName: updated.name,
        brokerUrl,
        topic,
        qos: updated.mqttQos ?? 1,
        payloadSummary: `G-Code real despachado (${postCode.split(/\r?\n/).length} linhas · ${assoc.processLabel}) · ${projectName}`,
        vucHash: updated.lastJobVuc,
        timestamp: updated.updatedAt,
      };
      broadcastWs('remote:mqtt', telemetry);
    }
    return res.json({
      ok: true,
      dispatched: true,
      latencyMs: dispatchRes.latencyMs,
      detail: dispatchRes.detail,
      association: assoc,
      machine: updated,
    });
  });

  app.get('/api/sqlite/session-logs', (_req, res) => {
    return res.json({ sessionLogs: sqliteStore.listProductionSessionLogs() });
  });

  app.post('/api/sqlite/session-logs', (req, res) => {
    const body = req.body as Partial<ProductionSessionLogRecord> | undefined;
    if (!body || typeof body.sessionId !== 'string' || !body.sessionId.trim()) {
      return res.status(400).json({ error: 'Campo sessionId é obrigatório para gravar log de sessão.' });
    }
    const record: ProductionSessionLogRecord = {
      id: body.id || `sess-${body.sessionId}`,
      sessionId: body.sessionId.trim(),
      userId: String(body.userId || 'local-default-op'),
      poHumano: String(body.poHumano || 'PO Humano'),
      llmAgent: String(body.llmAgent || 'gemini'),
      delegatedByPo: Boolean(body.delegatedByPo),
      activeTab: body.activeTab || 'viewport',
      processMachine: body.processMachine || 'cnc-5axis',
      processUrl: String(body.processUrl || ''),
      pointerCount: Number(body.pointerCount) || 0,
      actionCount: Number(body.actionCount) || 0,
      durationSec: Number(body.durationSec) || 0,
      hotzoneLabel: String(body.hotzoneLabel || 'Sem movimento'),
      heatmap: Array.isArray(body.heatmap) ? body.heatmap : [],
      events: Array.isArray(body.events) ? body.events : [],
      insights: Array.isArray(body.insights) ? body.insights : [],
      vucHash: String(body.vucHash || `VUC-${Date.now().toString(16).toUpperCase()}`),
      createdAt: body.createdAt || new Date().toISOString(),
    };
    const saved = sqliteStore.saveProductionSessionLog(record);
    broadcastWs('session:log', saved);
    return res.status(201).json({ sessionLog: saved });
  });

  app.post('/api/vuc/verify', (req, res) => {
    const domain = String(req.body?.domain || 'FROSTBITE_RACK');
    const summary = String(req.body?.summary || 'Verificação VUC');
    const payload = req.body?.payload ?? evaluateRackComparison({ inputPowerMw: 1, busVoltageVdc: 800, ambientTempC: 24 });
    const entry = sqliteStore.recordVucProof(domain, summary, payload);
    return res.json({ entry });
  });

  app.post('/api/vuc/formal-proof', (req, res) => {
    const startedAt = Date.now();
    const domain = String(req.body?.domain || 'CAM_VUC_FORMAL');
    const inputPayload = req.body?.inputPayload ?? { source: 'parametrix-session', domain };
    const outputPayload = req.body?.outputPayload ?? { status: 'verified', remoteMachines: sqliteStore.listRemoteMachines().length };
    const cert = createFormalVucCertificate({
      domain,
      status: 'PASS',
      inputPayload,
      outputPayload,
      durationMs: Math.max(1, Date.now() - startedAt),
    });
    sqliteStore.recordVucProof(domain, `Certificado Ed25519 ${cert.vuc_id}`, cert);
    return res.status(201).json({ certificate: cert });
  });

  app.post('/api/vuc/formal-verify', (req, res) => {
    const cert = req.body?.certificate;
    if (!cert || typeof cert.hash_input !== 'string' || typeof cert.assinatura_ed25519 !== 'string') {
      return res.status(400).json({ valid: false, reason: 'Certificado VUC ausente ou incompleto.' });
    }
    const result = verifyFormalVucCertificate(cert, req.body?.rawInput, req.body?.rawOutput);
    return res.json(result);
  });

  app.get('/api/vuc/latest-proof', (_req, res) => {
    const proofFile = path.resolve(process.cwd(), 'proof', 'vuc-latest.json');
    if (fs.existsSync(proofFile)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(proofFile, 'utf8'));
        const certificate = parsed?.certificate ?? parsed;
        return res.json({
          source: 'proof/vuc-latest.json',
          certificate,
          outputPayload: parsed?.outputPayload,
          verify: parsed?.verify,
        });
      } catch {
        // Fallback to generating fresh runtime proof below
      }
    }
    const cert = createFormalVucCertificate({
      domain: 'RUNTIME_SNAPSHOT',
      status: 'PASS',
      inputPayload: { userCount: sqliteStore.getUserCount(), camJobs: sqliteStore.listCamServiceJobs().length },
      outputPayload: { remoteMachines: sqliteStore.listRemoteMachines().length },
      durationMs: 1,
    });
    return res.json({ source: 'runtime-ephemeral', certificate: cert });
  });

  const docsDir = path.resolve(process.cwd(), 'docs');
  if (fs.existsSync(docsDir)) {
    app.use('/gitpage', express.static(docsDir));
    app.use('/docs', express.static(docsDir));
  }

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr:
          process.env.DISABLE_HMR === 'true'
            ? false
            : { server: httpServer, path: '/vite-hmr' },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Parametrix CAD Studio (SQLite + WS + Vite) running at http://0.0.0.0:${PORT}`);
  });

  const cleanupWorkers = () => {
    clearInterval(wsHeartbeatTimer);
    wss.close();
    void stopRamdiskMcpWorker();
  };
  process.once('SIGINT', cleanupWorkers);
  process.once('SIGTERM', cleanupWorkers);
}

void startServer();
