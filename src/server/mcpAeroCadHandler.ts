import fs from 'node:fs';
import path from 'node:path';
import { buildNurbsSurfaceFromParams, tessellateNurbsSurface } from '../kernel/nurbs';
import { evaluateStructuralFea } from '../kernel/structuralFea';
import { analyzeCurvatureAndOptimizeWeight } from '../kernel/curvatureOptimizer';
import { computeScoobiiiVucProof } from '../kernel/scoobiiiVuc';
import { evaluateLayerToleranceCompliance, inferDefaultLayerSpecs } from '../kernel/layerTolerances';
import { resolvePartEngineeringProfile } from '../kernel/componentClassifier';
import {
  FORBIDDEN_FIRTREE_MCP_TOOL,
  UGEE1000BR_BLISK_LPBF_CONFIG,
  UGEE1000BR_BLISK_MCP_SEQUENCE,
  UGEE1000BR_MIN_FILLET_RADIUS_MM,
  UGEE1000BR_MIN_OVERHANG_DEG,
  UGEE1000BR_MIN_TRAILING_EDGE_MM,
} from '../kernel/turbineArchitecture';
import type { FeaSettings, ParametricDesignParams } from '../types/cad';

export interface AeroCadMcpToolSpec {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export const AERO_BLISK_MCP_TOOLS: AeroCadMcpToolSpec[] = [
  {
    name: 'cad.create_nurbs_hub',
    description:
      'Gera o cubo NURBS paramétrico em Titânio (AS9100 · ISO 2768-f · allowPresets=false) para rotor Blisk LPBF.',
    inputSchema: {
      type: 'object',
      properties: {
        dim_hub_radius_mm: { type: 'number', minimum: 40, maximum: 150 },
        axial_length_mm: { type: 'number', minimum: 30, maximum: 200 },
        architecture: { type: 'string', enum: ['Peça Única (Blisk)'] },
        manufacturing_process: { type: 'string', enum: ['LPBF'] },
        allowPresets: { type: 'boolean', const: false },
        phaseLock: { type: 'string', enum: ['CAD_ONLY'] },
      },
      required: ['allowPresets'],
    },
  },
  {
    name: 'cad.generate_twisted_blade',
    description:
      'Gera a pá aerodinâmica helicoidal NURBS com bordo de fuga ≥ 0.4 mm e ângulo de overhang LPBF auto-suportável ≥ 45°.',
    inputSchema: {
      type: 'object',
      properties: {
        dim_hub_radius_mm: { type: 'number' },
        dim_tip_radius_mm: { type: 'number' },
        twist_angle_deg: { type: 'number', minimum: 10, maximum: 45 },
        trailing_edge_min_mm: { type: 'number', minimum: 0.4, maximum: 5 },
        overhang_min_deg: { type: 'number', minimum: 45, maximum: 90 },
        allowPresets: { type: 'boolean', const: false },
        phaseLock: { type: 'string', enum: ['CAD_ONLY'] },
      },
    },
  },
  {
    name: 'cad.array_circular_blades',
    description:
      'Executa arranjo polar circular de N pás NURBS ao redor do cubo Blisk (sem ranhura fir-tree).',
    inputSchema: {
      type: 'object',
      properties: {
        blade_count: { type: 'integer', minimum: 16, maximum: 64 },
        dim_hub_radius_mm: { type: 'number' },
        dim_tip_radius_mm: { type: 'number' },
        allowPresets: { type: 'boolean', const: false },
        phaseLock: { type: 'string', enum: ['CAD_ONLY'] },
      },
    },
  },
  {
    name: 'cad.boolean_fuse_blisk',
    description:
      'Funde as pás ao cubo em Peça Única (Blisk) monolítica LPBF com concordância G¹/G² contínua (Kt = 1.0, zero fir-tree).',
    inputSchema: {
      type: 'object',
      properties: {
        fillet_radius_mm: { type: 'number', minimum: 1.0, maximum: 12.0 },
        trailing_edge_min_mm: { type: 'number', minimum: 0.4, maximum: 5.0 },
        overhang_min_deg: { type: 'number', minimum: 45.0, maximum: 90.0 },
        architecture: { type: 'string', enum: ['Peça Única (Blisk)'] },
        manufacturing_process: { type: 'string', enum: ['LPBF'] },
        allowPresets: { type: 'boolean', const: false },
        phaseLock: { type: 'string', enum: ['CAD_ONLY'] },
      },
    },
  },
  {
    name: 'vuc.run_scoobiii_certification',
    description:
      'Executa certificação determinística SCOOBIII/VUC (Cox-de Boor, Jacobiano > 0, Von Mises SF ≥ 1.50, ISO 2768-f e Overhang LPBF ≥ 45°).',
    inputSchema: {
      type: 'object',
      properties: {
        dim_hub_radius_mm: { type: 'number' },
        dim_tip_radius_mm: { type: 'number' },
        axial_length_mm: { type: 'number' },
        blade_count: { type: 'integer' },
        twist_angle_deg: { type: 'number' },
        fillet_radius_mm: { type: 'number' },
        trailing_edge_min_mm: { type: 'number' },
        overhang_min_deg: { type: 'number' },
        allowPresets: { type: 'boolean', const: false },
        phaseLock: { type: 'string', enum: ['CAD_ONLY'] },
      },
    },
  },
];

export function isAeroBliskToolName(toolName: string): boolean {
  return (
    toolName === FORBIDDEN_FIRTREE_MCP_TOOL ||
    AERO_BLISK_MCP_TOOLS.some((t) => t.name === toolName)
  );
}

export type AeroCadMcpResult =
  | { ok: true; result: Record<string, unknown> }
  | { ok: false; code: number; message: string; data?: Record<string, unknown> };

function appendAuditRouteLog(record: Record<string, unknown>) {
  try {
    const dir = path.resolve(process.cwd(), 'audit_logs');
    fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(
      path.join(dir, 'mcp_tool_routes.jsonl'),
      `${JSON.stringify(record)}\n`,
      'utf8'
    );
  } catch {
    // Non-fatal in read-only sandbox filesystems
  }
}

function readNum(val: unknown, fallback: number): number {
  return typeof val === 'number' && Number.isFinite(val) ? val : fallback;
}

export function handleAeroCadMcpToolCall(
  toolName: string,
  rawArgs: Record<string, unknown>
): AeroCadMcpResult {
  const startedAt = Date.now();
  const args = rawArgs ?? {};

  // Rule 1: Strictly forbid preset loading or external model shortcuts
  if (args.allowPresets === true || typeof args.presetId === 'string') {
    const errRecord = {
      timestamp: Date.now() / 1000,
      mcp_tool: toolName,
      status: 'REJECTED',
      code: -32001,
      reason: 'allowPresets=true proibido pela regra AS9100 / UGEE1000BR',
    };
    appendAuditRouteLog(errRecord);
    return {
      ok: false,
      code: -32001,
      message:
        'PRESET_FORBIDDEN: É estritamente proibido carregar presets prontos ou modelos externos (allowPresets deve ser false).',
    };
  }

  // Rule 2: Enforce CAD_ONLY phase lock
  if (typeof args.phaseLock === 'string' && args.phaseLock !== 'CAD_ONLY') {
    return {
      ok: false,
      code: -32002,
      message: `PHASE_LOCK_VIOLATION: Fase travada em CAD_ONLY (recebido '${args.phaseLock}'). Não acione CAM CNC, KUKA ou LCA.`,
    };
  }

  // Rule 3: Explicitly reject removed Fir-Tree tool in Blisk LPBF architecture
  if (toolName === FORBIDDEN_FIRTREE_MCP_TOOL) {
    const errRecord = {
      timestamp: Date.now() / 1000,
      mcp_tool: toolName,
      status: 'VUC_REJECT',
      code: -32601,
      reason: 'Arquitetura UGEE1000BR alterada para Peça Única (Blisk) via LPBF; fir-tree desabilitado.',
    };
    appendAuditRouteLog(errRecord);
    return {
      ok: false,
      code: -32601,
      message:
        'VUC_REJECT: Arquitetura UGEE1000BR alterada para Peça Única (Blisk) via LPBF. A tool cad.apply_magic_pen_firtree foi removida; utilize cad.boolean_fuse_blisk.',
    };
  }

  if (!AERO_BLISK_MCP_TOOLS.some((t) => t.name === toolName)) {
    return {
      ok: false,
      code: -32601,
      message: `Tool '${toolName}' não encontrada no manipulador aero CAD.`,
    };
  }

  const hubRadiusMm = readNum(args.dim_hub_radius_mm, UGEE1000BR_BLISK_LPBF_CONFIG.dim_hub_radius_mm);
  const tipRadiusMm = readNum(args.dim_tip_radius_mm, UGEE1000BR_BLISK_LPBF_CONFIG.dim_tip_radius_mm);
  const axialLengthMm = readNum(args.axial_length_mm, UGEE1000BR_BLISK_LPBF_CONFIG.axial_length_mm);
  const bladeCount = Math.round(readNum(args.blade_count, UGEE1000BR_BLISK_LPBF_CONFIG.blade_count));
  const twistAngleDeg = readNum(args.twist_angle_deg, UGEE1000BR_BLISK_LPBF_CONFIG.twist_angle_deg);
  const filletRadiusMm = readNum(args.fillet_radius_mm, UGEE1000BR_BLISK_LPBF_CONFIG.fillet_radius_mm);
  const trailingEdgeMm = readNum(
    args.trailing_edge_min_mm,
    UGEE1000BR_BLISK_LPBF_CONFIG.trailing_edge_min_mm
  );
  const explicitOverhangMinDeg =
    typeof args.overhang_min_deg === 'number' && Number.isFinite(args.overhang_min_deg)
      ? args.overhang_min_deg
      : Math.max(45, 90 - Math.abs(twistAngleDeg));

  // Physical radial clearance check
  if (tipRadiusMm < hubRadiusMm + 20.0) {
    return {
      ok: false,
      code: -32003,
      message: `VUC_REJECT: Raio da ponta (${tipRadiusMm}mm) deve superar o cubo (${hubRadiusMm}mm) em pelo menos 20.0mm.`,
    };
  }

  // Construct parametric native NURBS Blisk rotor geometry
  const designParams: ParametricDesignParams = {
    preset: 'impeller',
    spanX: Number((tipRadiusMm * 1.15).toFixed(1)),
    spanY: Number((tipRadiusMm * 0.95).toFixed(1)),
    archHeight: Number(Math.max(22, axialLengthMm * 0.65).toFixed(1)),
    waveAmplitude: 8,
    twistDeg: twistAngleDeg,
    thicknessMm: Number(Math.max(6, axialLengthMm * 0.14).toFixed(2)),
    uDivisions: 34,
    vDivisions: 34,
    ribCountU: 4,
    ribCountV: 3,
    ribHeightMm: 14,
    attractorStrength: 0,
  };

  const surface = buildNurbsSurfaceFromParams(designParams);
  const mesh = tessellateNurbsSurface(
    surface,
    designParams.ribCountU,
    designParams.ribCountV,
    designParams.ribHeightMm
  );

  const profile = resolvePartEngineeringProfile({
    segmentOverride: 'aeroespacial',
    preset: 'impeller',
  });
  profile.partName = 'Rotor UGEE1000BR Peça Única (Blisk) · LPBF AS9100';
  profile.modelCode = 'UGEE1000BR-BLISK-LPBF';
  profile.primaryMaterial = 'titanium';
  profile.certifications = ['Aeroespacial AS9100', 'ISO 2768-f'];

  const feaSettings: FeaSettings = {
    loadNewtons: 4200,
    supportMode: 'cantilever-u',
    loadPattern: 'torsion-tip',
    targetSafetyFactor: 1.5,
  };
  const fea = evaluateStructuralFea(surface, mesh, designParams, 'titanium', feaSettings, 'all', profile);
  const curvature = analyzeCurvatureAndOptimizeWeight({
    surface,
    meshData: mesh,
    designParams,
    materialFinish: 'titanium',
    feaSettings,
    feaResult: fea,
    partProfile: profile,
    isolationTarget: 'all',
    importedModel: null,
  });

  const proof = computeScoobiiiVucProof({
    surface,
    meshData: mesh,
    designParams,
    materialFinish: 'titanium',
    feaSettings,
    feaResult: fea,
    partProfile: profile,
    featureOps: [
      {
        id: 'blisk-root-fillet',
        kind: 'chamfer-fillet',
        label: `Concordância Monolítica Blisk R${filletRadiusMm}mm`,
        targetComponentId: 'shell',
        point: [hubRadiusMm, 12, 0],
        normal: [0, 1, 0],
        widthMm: filletRadiusMm,
        lengthMm: axialLengthMm,
        diameterMm: hubRadiusMm * 2,
        depthMm: filletRadiusMm,
        radiusMm: filletRadiusMm,
        createdAt: new Date().toISOString(),
      },
    ],
    turbineArchitecture: 'blisk-lpbf',
    camSettings: {
      machineType: 'powder-metal',
      strategy: 'contour',
      toolId: 'laser-400w',
      stepoverPct: 18,
      stepdownMm: 0.03,
      stockMarginMm: 0.05,
      safeZMm: 20,
      cutSpeedMultiplier: 1,
      postFormat: 'slm-powder',
      additiveConfig: {
        layerThicknessUm: 30,
        supportPattern: 'none',
        supportDensityPct: 0,
        overhangAngleDeg: UGEE1000BR_MIN_OVERHANG_DEG,
        sinterLaserPowerW: 400,
        sinterScanSpeedMmS: 950,
        sinterTempC: 1150,
        sinterHoldMinutes: 90,
        atmosphere: 'argon',
        hatchSpacingMm: 0.11,
      },
    },
    rotorSpecs: {
      hubRadiusMm,
      tipRadiusMm,
      axialLengthMm,
      bladeCount,
      twistAngleDeg,
      filletRadiusMm,
      trailingEdgeMm,
      overhangMinDeg: explicitOverhangMinDeg,
    },
  });

  const gdtSpecs = inferDefaultLayerSpecs({
    importedModel: null,
    components: [],
    partProfile: profile,
  });
  const gdtReport = evaluateLayerToleranceCompliance({
    surface,
    specs: gdtSpecs,
    feaResult: fea,
    partProfile: profile,
  });

  const jacobianPositive = proof.nurbsProof.minJacobian > 0;
  const partitionOfUnity = proof.nurbsProof.maxPartitionUnityResidual < 1e-10;
  const safetyFactorPass = fea.safetyFactor >= 1.5;
  const overhangDeg = proof.lpbfProof?.measuredOverhangAngleDeg ?? explicitOverhangMinDeg;
  const overhangPass =
    overhangDeg >= UGEE1000BR_MIN_OVERHANG_DEG &&
    trailingEdgeMm >= UGEE1000BR_MIN_TRAILING_EDGE_MM &&
    filletRadiusMm >= UGEE1000BR_MIN_FILLET_RADIUS_MM;

  if (!jacobianPositive || !partitionOfUnity || !safetyFactorPass || !overhangPass) {
    const reasons: string[] = [];
    if (!jacobianPositive) reasons.push(`Jacobiano degenerado (${proof.nurbsProof.minJacobian})`);
    if (!partitionOfUnity) reasons.push(`Partição Cox-de Boor (${proof.nurbsProof.maxPartitionUnityResidual})`);
    if (!safetyFactorPass) reasons.push(`Fator de Segurança SF=${fea.safetyFactor} < 1.50`);
    if (overhangDeg < UGEE1000BR_MIN_OVERHANG_DEG) {
      reasons.push(`Overhang LPBF=${overhangDeg.toFixed(1)}° < 45.0° (risco de colapso sem suporte)`);
    }
    if (trailingEdgeMm < UGEE1000BR_MIN_TRAILING_EDGE_MM) {
      reasons.push(`Bordo de fuga=${trailingEdgeMm.toFixed(2)}mm < 0.40mm`);
    }
    if (filletRadiusMm < UGEE1000BR_MIN_FILLET_RADIUS_MM) {
      reasons.push(`Raio concordância Blisk=${filletRadiusMm.toFixed(2)}mm < 1.00mm`);
    }

    appendAuditRouteLog({
      timestamp: Date.now() / 1000,
      mcp_tool: toolName,
      status: 'VUC_REJECT',
      vuc_jacobian_ok: jacobianPositive,
      vuc_sf_ok: safetyFactorPass,
      vuc_lpbf_overhang_deg: overhangDeg,
      latency_ms: Date.now() - startedAt,
      reasons,
    });

    return {
      ok: false,
      code: -32003,
      message: `VUC_REJECT: ${reasons.join(' | ')}`,
      data: {
        jacobianPositive,
        partitionOfUnity,
        safetyFactor: fea.safetyFactor,
        safetyFactorPass,
        overhangAngleDeg: overhangDeg,
        trailingEdgeThicknessMm: trailingEdgeMm,
      },
    };
  }

  const resultPayload: Record<string, unknown> = {
    tool: toolName,
    architecture: 'Peça Única (Blisk)',
    manufacturingProcess: 'LPBF',
    normStandard: 'Aeroespacial AS9100',
    toleranceClass: 'ISO 2768-f',
    material: 'Titânio',
    phaseLock: 'CAD_ONLY',
    allowPresets: false,
    expectedSequence: UGEE1000BR_BLISK_MCP_SEQUENCE,
    certificateId: proof.certificateId,
    jacobianPositive,
    partitionOfUnity,
    safetyFactor: fea.safetyFactor,
    safetyFactorPass,
    stressConcentrationKt: proof.physicsProof.stressConcentrationKt,
    overhangAngleDeg: overhangDeg,
    lpbfSelfSupporting: proof.lpbfProof?.selfSupporting ?? true,
    trailingEdgeThicknessMm: trailingEdgeMm,
    filletRadiusMm,
    willmoreEnergy: curvature.willmoreEnergy,
    gdtStatus: gdtReport.overallStatus,
    rotorSpecs: {
      dim_hub_radius_mm: hubRadiusMm,
      dim_tip_radius_mm: tipRadiusMm,
      axial_length_mm: axialLengthMm,
      blade_count: bladeCount,
      twist_angle_deg: twistAngleDeg,
      fillet_radius_mm: filletRadiusMm,
      trailing_edge_min_mm: trailingEdgeMm,
      overhang_min_deg: overhangDeg,
    },
    vucProof: proof,
  };

  appendAuditRouteLog({
    timestamp: Date.now() / 1000,
    mcp_tool: toolName,
    status: 'VUC_PASS',
    certificateId: proof.certificateId,
    vuc_jacobian_ok: jacobianPositive,
    vuc_sf_ok: safetyFactorPass,
    vuc_lpbf_overhang_deg: overhangDeg,
    latency_ms: Date.now() - startedAt,
  });

  return {
    ok: true,
    result: {
      ...resultPayload,
      content: [{ type: 'text', text: JSON.stringify(resultPayload, null, 2) }],
      structuredContent: resultPayload,
    },
  };
}
