import {
  parse3DM,
  parseDXF,
  parseIPTAsync,
  parseOBJ,
  parseSTEPAsync,
  parseSTL,
  parseSVGToCad,
} from './cadFormats';
import { convertImageToCadModel, isRasterImageFilename } from './imageToCad';
import { buildSpurGearModel } from './spurGear';
import { buildRhinoFrostbiteRackObj, buildRhinoRockShoxForkObj } from './rhinoGeometryEngine';
import {
  buildCncFlangeModel,
  buildKukaEndEffectorModel,
  buildMetalPowderBracketModel,
  buildResinSlaMicrofluidicMoldModel,
  buildSocHybridInterposerModel,
} from './libraryCadAssemblies';
import { buildBliskLpbfAdditiveSettings, UGEE1000BR_BLISK_LPBF_CONFIG } from './turbineArchitecture';
import type {
  ApplicationSegment,
  CadFeatureOperation,
  CamSettings,
  DisplayMode,
  FeaSettings,
  ImportedCadModel,
  MaterialFinish,
  ParametricDesignParams,
  PartEngineeringProfile,
} from '../types/cad';

export const ACCEPTED_CAD_EXTENSIONS =
  '.stl,.obj,.dxf,.3dm,.step,.stp,.ifc,.ipt,.svg,.png,.jpg,.jpeg,.webp';

/**
 * Parses any uploaded CAD or raster/vector image file into a unified 3D ImportedCadModel.
 */
export async function parseUploadedCadOrImageFile(file: File): Promise<ImportedCadModel> {
  const ext = file.name.includes('.') ? file.name.split('.').pop()!.toLowerCase() : '';
  if (ext === 'stl') {
    return parseSTL(await file.arrayBuffer(), file.name);
  }
  if (ext === 'obj') {
    return parseOBJ(await file.text(), file.name);
  }
  if (ext === 'dxf') {
    return parseDXF(await file.text(), file.name);
  }
  if (ext === '3dm') {
    return parse3DM(await file.arrayBuffer(), file.name);
  }
  if (ext === 'step' || ext === 'stp' || ext === 'ifc') {
    return parseSTEPAsync(await file.arrayBuffer(), file.name, ext === 'ifc' ? 'IFC' : 'STEP');
  }
  if (ext === 'ipt') {
    return parseIPTAsync(await file.arrayBuffer(), file.name);
  }
  if (ext === 'svg') {
    return parseSVGToCad(await file.text(), file.name);
  }
  if (isRasterImageFilename(file.name, file.type)) {
    const { model } = await convertImageToCadModel({
      filename: file.name,
      mimeType: file.type,
      blobOrBuffer: file,
    });
    return model;
  }
  throw new Error(
    `Extensão .${ext || '?'} não suportada. Use STL, OBJ, DXF, 3DM, STEP/STP, IFC, IPT, SVG, PNG, JPG ou WEBP.`
  );
}

export interface FullWorkspacePreset {
  id: string;
  title: string;
  badge: string;
  subtitle: string;
  segment: ApplicationSegment;
  graphTemplateId: string;
  designParams: ParametricDesignParams;
  camSettings: CamSettings;
  feaSettings: FeaSettings;
  materialFinish: MaterialFinish;
  displayMode: DisplayMode;
  partProfileOverride?: Partial<PartEngineeringProfile>;
  buildImportedModel?: () => ImportedCadModel;
  initialFeatures?: CadFeatureOperation[];
  /** Exibe a máquina CNC na cena ao carregar o preset (padrão: true). */
  showMachine?: boolean;
  /** Exibe o toolpath CAM na cena ao carregar o preset (padrão: true). */
  showToolpath?: boolean;
}

const ROCKSHOX_FORK_ASSEMBLY_OBJ = buildRhinoRockShoxForkObj();

export const WORKSPACE_PROJECT_PRESETS: FullWorkspacePreset[] = [
  {
    id: 'preset-dh-fork',
    title: 'RockShox BoXXer Ultimate 27.5" (Ref. GAN Controlada)',
    badge: 'ISO 4210 · Ref. GAN Controlada',
    subtitle: 'Conjunto multi-peça com 7 layers, Object Mask, FEA 5400 N, parafuso M6 e correção GAN determinística.',
    segment: 'ciclismo-mobilidade',
    graphTemplateId: 'tpl-bim-shell',
    designParams: {
      preset: 'shell',
      spanX: 165,
      spanY: 115,
      archHeight: 46,
      waveAmplitude: 8,
      twistDeg: 0,
      thicknessMm: 8,
      uDivisions: 32,
      vDivisions: 32,
      ribCountU: 4,
      ribCountV: 3,
      ribHeightMm: 16,
      attractorStrength: 0,
    },
    camSettings: {
      machineType: 'cnc-5axis',
      strategy: 'contour',
      toolId: 'tool-ball-8',
      stepoverPct: 20,
      stepdownMm: 2.0,
      stockMarginMm: 0.15,
      safeZMm: 30,
      cutSpeedMultiplier: 1.0,
      postFormat: 'fanuc-nc',
    },
    feaSettings: {
      loadNewtons: 5400,
      supportMode: 'four-corner-pins',
      loadPattern: 'torsion-tip',
      targetSafetyFactor: 2.5,
    },
    materialFinish: 'aluminum',
    displayMode: 'component-pbr',
    showMachine: false,
    showToolpath: false,
    buildImportedModel: () =>
      parseOBJ(ROCKSHOX_FORK_ASSEMBLY_OBJ, 'RockShox_BoXXer_DH.obj'),
    initialFeatures: [
      {
        id: 'feat-init-m6',
        kind: 'threaded-bolt',
        label: 'Parafuso M6×1.0 Coroa CNC',
        targetComponentId: 'COMP-4',
        point: [36, 132, 16],
        normal: [0, 0, 1],
        widthMm: 10,
        lengthMm: 10,
        diameterMm: 6,
        depthMm: 16,
        threadSpec: 'M6',
        threadPitchMm: 1.0,
        headStyle: 'allen',
        createdAt: 'Preset',
      },
    ],
  },
  {
    id: 'preset-aero-titanium',
    title: 'Rotor Blisk UGEE1000BR Monolítico (LPBF)',
    badge: 'AS9100 · ISO 2768-f · LPBF',
    subtitle:
      'Blisk monolítico em Titânio sem fir-tree (cad.boolean_fuse_blisk): 32 pás, torção 34.5°, 0% suporte, overhang ≥45° e prova SCOOBIII.',
    segment: 'aeroespacial',
    graphTemplateId: 'tpl-turbine-5axis',
    designParams: {
      preset: 'impeller',
      spanX: UGEE1000BR_BLISK_LPBF_CONFIG.dim_tip_radius_mm * 2,
      spanY: UGEE1000BR_BLISK_LPBF_CONFIG.dim_tip_radius_mm * 2,
      archHeight: UGEE1000BR_BLISK_LPBF_CONFIG.axial_length_mm,
      waveAmplitude: 16,
      twistDeg: UGEE1000BR_BLISK_LPBF_CONFIG.twist_angle_deg,
      thicknessMm: 5.0,
      uDivisions: 34,
      vDivisions: 34,
      ribCountU: 6,
      ribCountV: 4,
      ribHeightMm: 14,
      attractorStrength: 0,
    },
    camSettings: {
      machineType: 'powder-metal',
      strategy: 'isoparm',
      toolId: 'tool-ball-8',
      stepoverPct: 18,
      stepdownMm: 1.5,
      stockMarginMm: 0.1,
      safeZMm: 28,
      cutSpeedMultiplier: 0.9,
      postFormat: 'fanuc-nc',
      additiveConfig: buildBliskLpbfAdditiveSettings(),
    },
    feaSettings: {
      loadNewtons: 4500,
      supportMode: 'edge-clamped',
      loadPattern: 'center-point',
      targetSafetyFactor: 1.5,
    },
    materialFinish: 'titanium',
    displayMode: 'component-pbr',
    showMachine: false,
    showToolpath: false,
    partProfileOverride: {
      partName: 'Rotor Blisk UGEE1000BR — Peça Única LPBF (AS9100)',
      manufacturer: 'Aero Concepts / Parametrix Aero',
      modelCode: 'UGEE1000BR-BLISK-LPBF',
    },
  },
  {
    id: 'preset-cnc-flange',
    title: 'Flange Industrial ISO 2768 + Parafusos M8',
    badge: 'ASME Y14.5 · CNC',
    subtitle: 'Flange usinado Ø184 mm com cubo torneado, furo Ø64 H7, rasgo de chaveta DIN 6885 e 4× parafusos M8 ISO 4762.',
    segment: 'industrial-cnc',
    graphTemplateId: 'tpl-bim-shell',
    designParams: {
      preset: 'cavity',
      spanX: 184,
      spanY: 184,
      archHeight: 32,
      waveAmplitude: 4,
      twistDeg: 0,
      thicknessMm: 14,
      uDivisions: 30,
      vDivisions: 30,
      ribCountU: 3,
      ribCountV: 3,
      ribHeightMm: 12,
      attractorStrength: 0,
    },
    camSettings: {
      machineType: 'cnc-3axis',
      strategy: 'contour',
      toolId: 'tool-flat-12',
      stepoverPct: 28,
      stepdownMm: 3.0,
      stockMarginMm: 0.2,
      safeZMm: 25,
      cutSpeedMultiplier: 1.1,
      postFormat: 'fanuc-nc',
    },
    feaSettings: {
      loadNewtons: 6500,
      supportMode: 'edge-clamped',
      loadPattern: 'center-point',
      targetSafetyFactor: 2.8,
    },
    materialFinish: 'aluminum',
    displayMode: 'component-pbr',
    showMachine: false,
    showToolpath: false,
    buildImportedModel: () => buildCncFlangeModel(),
  },
  {
    id: 'preset-gear-m2-z24',
    title: 'Engrenagem Cilíndrica M2 Z24 (ISO 53 · 7075-T6)',
    badge: 'ISO 53 · 24 dentes',
    subtitle:
      'Corpo único Ø52 mm, furo Ø12 H7 e 4 alívios Ø8 gerados por kernel de evolvente — CAM 3-eixos, FEA e exportação STEP/STL.',
    segment: 'industrial-cnc',
    graphTemplateId: 'tpl-bim-shell',
    designParams: {
      preset: 'cavity',
      spanX: 52,
      spanY: 52,
      archHeight: 20,
      waveAmplitude: 2,
      twistDeg: 0,
      thicknessMm: 12,
      uDivisions: 26,
      vDivisions: 26,
      ribCountU: 3,
      ribCountV: 3,
      ribHeightMm: 8,
      attractorStrength: 0,
    },
    camSettings: {
      machineType: 'cnc-3axis',
      strategy: 'contour',
      toolId: 'tool-ball-4',
      stepoverPct: 30,
      stepdownMm: 1.5,
      stockMarginMm: 0.2,
      safeZMm: 20,
      cutSpeedMultiplier: 1.0,
      postFormat: 'fanuc-nc',
    },
    feaSettings: {
      loadNewtons: 1200,
      supportMode: 'edge-clamped',
      loadPattern: 'center-point',
      targetSafetyFactor: 2.0,
    },
    materialFinish: 'aluminum',
    displayMode: 'component-pbr',
    partProfileOverride: {
      partName: 'Engrenagem Cilíndrica de Dentes Retos M2 Z24',
      manufacturer: 'Scoobiii / Parametrix',
      modelCode: 'PX-GEAR-M2-Z24-20PA',
    },
    showMachine: false,
    showToolpath: false,
    buildImportedModel: () => buildSpurGearModel(),
  },
  {
    id: 'preset-bim-dome',
    title: 'Cobertura Abóbada + Waffle BIM (NBR 8800)',
    badge: 'ABNT NBR · BIM',
    subtitle: 'Casca NURBS dupla curvatura com grelha IfcBeam/IfcMember, carga 9500 N e Grasshopper.',
    segment: 'arquitetura-bim',
    graphTemplateId: 'tpl-bim-shell',
    designParams: {
      preset: 'diagrid',
      spanX: 240,
      spanY: 165,
      archHeight: 62,
      waveAmplitude: 14,
      twistDeg: 8,
      thicknessMm: 8.5,
      uDivisions: 36,
      vDivisions: 36,
      ribCountU: 6,
      ribCountV: 5,
      ribHeightMm: 20,
      attractorStrength: 0,
    },
    camSettings: {
      machineType: 'cnc-5axis',
      strategy: 'isoparm',
      toolId: 'tool-ball-8',
      stepoverPct: 24,
      stepdownMm: 2.5,
      stockMarginMm: 0.25,
      safeZMm: 30,
      cutSpeedMultiplier: 1.0,
      postFormat: 'fanuc-nc',
    },
    feaSettings: {
      loadNewtons: 9500,
      supportMode: 'edge-clamped',
      loadPattern: 'uniform-pressure',
      targetSafetyFactor: 2.0,
    },
    materialFinish: 'oak',
    displayMode: 'component-pbr',
    showMachine: false,
    showToolpath: false,
  },
  {
    id: 'preset-robot-6axis',
    title: 'Efetuador / Molde Robô KUKA 6-Eixos',
    badge: 'ISO 10218 · KRL',
    subtitle: 'Efetuador paralelo CFRP com flange ISO 9409-1-50-4-M6, guia linear dupla, manifold pneumático e pós-proc KRL.',
    segment: 'robotica',
    graphTemplateId: 'tpl-robot-plugin',
    designParams: {
      preset: 'cavity',
      spanX: 165,
      spanY: 120,
      archHeight: 180,
      waveAmplitude: 10,
      twistDeg: 0,
      thicknessMm: 11,
      uDivisions: 34,
      vDivisions: 34,
      ribCountU: 4,
      ribCountV: 4,
      ribHeightMm: 16,
      attractorStrength: 18,
    },
    camSettings: {
      machineType: 'robot-6axis',
      strategy: 'isoparm',
      toolId: 'tool-robot-spindle',
      stepoverPct: 22,
      stepdownMm: 2.0,
      stockMarginMm: 0.2,
      safeZMm: 35,
      cutSpeedMultiplier: 1.0,
      postFormat: 'kuka-krl',
    },
    feaSettings: {
      loadNewtons: 3600,
      supportMode: 'four-corner-pins',
      loadPattern: 'center-point',
      targetSafetyFactor: 2.3,
    },
    materialFinish: 'carbon-fiber',
    displayMode: 'component-pbr',
    showMachine: false,
    showToolpath: false,
    buildImportedModel: () => buildKukaEndEffectorModel(),
  },
  {
    id: 'preset-frostbite-rack',
    title: 'Rack #FrostbiteEngine vs @nvidia (1 MW · 800 VDC HVAC)',
    badge: '7nm CMOS · 800VDC',
    subtitle:
      'Datacenter pronto funcional com liquid cooling 800VDC (sem braço mecânico), robôs humanoides de manutenção/atualização e lâminas 7nm 500MHz.',
    segment: 'robotica',
    graphTemplateId: 'tpl-bim-shell',
    designParams: {
      preset: 'diagrid',
      spanX: 210,
      spanY: 135,
      archHeight: 38,
      waveAmplitude: 6,
      twistDeg: 0,
      thicknessMm: 9.5,
      uDivisions: 32,
      vDivisions: 32,
      ribCountU: 6,
      ribCountV: 4,
      ribHeightMm: 18,
      attractorStrength: 0,
    },
    camSettings: {
      machineType: 'cnc-5axis',
      strategy: 'contour',
      toolId: 'tool-ball-8',
      stepoverPct: 24,
      stepdownMm: 2.0,
      stockMarginMm: 0.15,
      safeZMm: 30,
      cutSpeedMultiplier: 1.0,
      postFormat: 'fanuc-nc',
    },
    feaSettings: {
      loadNewtons: 4200,
      supportMode: 'four-corner-pins',
      loadPattern: 'uniform-pressure',
      targetSafetyFactor: 2.5,
    },
    materialFinish: 'aluminum',
    displayMode: 'component-pbr',
    showMachine: false,
    showToolpath: false,
    partProfileOverride: {
      partName: 'Rack #FrostbiteEngine 1 MW 800VDC Busbar + HVAC',
      manufacturer: 'Frostbite Interaction-Net Research (Pré-Silício GDS)',
      modelCode: 'FB-7NM-1MW-800VDC',
    },
    buildImportedModel: () =>
      parseOBJ(buildRhinoFrostbiteRackObj(), 'Rack_Frostbite_vs_Nvidia_1MW_800VDC.obj'),
  },
  {
    id: 'preset-soc-hybrid',
    title: 'SoC CPU/GPU Silício + Interposer Óptico/Híbrido',
    badge: '7nm · CPO / Laser',
    subtitle: 'Substrato ABF, interposer silício 2.5D, 2× dies 7nm, 4× pilhas HBM3E, guias ópticos WDM/CPO e anel IHS.',
    segment: 'aeroespacial',
    graphTemplateId: 'tpl-bim-shell',
    designParams: {
      preset: 'cavity',
      spanX: 164,
      spanY: 152,
      archHeight: 20,
      waveAmplitude: 3,
      twistDeg: 0,
      thicknessMm: 8.5,
      uDivisions: 34,
      vDivisions: 34,
      ribCountU: 4,
      ribCountV: 4,
      ribHeightMm: 10,
      attractorStrength: 0,
    },
    camSettings: {
      machineType: 'laser-cut',
      strategy: 'isoparm',
      toolId: 'tool-ball-4',
      stepoverPct: 16,
      stepdownMm: 1.0,
      stockMarginMm: 0.05,
      safeZMm: 22,
      cutSpeedMultiplier: 1.2,
      postFormat: 'laser-g',
    },
    feaSettings: {
      loadNewtons: 1800,
      supportMode: 'edge-clamped',
      loadPattern: 'uniform-pressure',
      targetSafetyFactor: 3.0,
    },
    materialFinish: 'titanium',
    displayMode: 'component-pbr',
    showMachine: false,
    showToolpath: false,
    partProfileOverride: {
      partName: 'Chiplet SoC Híbrido Silício + Óptico (CPO)',
      manufacturer: 'Parametrix Semiconductor Lab',
      modelCode: 'SOC-CPO-7NM-H',
    },
    buildImportedModel: () => buildSocHybridInterposerModel(),
  },
  {
    id: 'preset-metal-powder',
    title: 'Suporte Ti-6Al-4V — Impressão Pó Metálico (LPBF)',
    badge: 'SLM / Pó Metálico',
    subtitle: 'Suporte topológico Ti-6Al-4V com treliça Y auto-suportável ≥45° (0% suporte), olhal clevis Ø24 H7 e feixe 400W.',
    segment: 'aeroespacial',
    graphTemplateId: 'tpl-turbine-5axis',
    designParams: {
      preset: 'shell',
      spanX: 150,
      spanY: 110,
      archHeight: 110,
      waveAmplitude: 14,
      twistDeg: 22,
      thicknessMm: 9.0,
      uDivisions: 60,
      vDivisions: 60,
      ribCountU: 5,
      ribCountV: 4,
      ribHeightMm: 15,
      attractorStrength: 8,
    },
    camSettings: {
      machineType: 'powder-metal',
      strategy: 'isoparm',
      toolId: 'tool-ball-4',
      stepoverPct: 20,
      stepdownMm: 0.5,
      stockMarginMm: 0.1,
      safeZMm: 24,
      cutSpeedMultiplier: 1.0,
      postFormat: 'slm-powder',
    },
    feaSettings: {
      loadNewtons: 5200,
      supportMode: 'four-corner-pins',
      loadPattern: 'center-point',
      targetSafetyFactor: 2.4,
    },
    materialFinish: 'titanium',
    displayMode: 'component-pbr',
    showMachine: false,
    showToolpath: false,
    buildImportedModel: () => buildMetalPowderBracketModel(),
  },
  {
    id: 'preset-resin-sla',
    title: 'Molde Óptico / Microfluídico — Resina UV (SLA)',
    badge: 'SLA · Resina 405nm',
    subtitle: 'Bloco óptico SLA 405 nm com 2× lentes asféricas convexas, rede microfluídica serpentina e portas Luer-Lock.',
    segment: 'medico',
    graphTemplateId: 'tpl-bim-shell',
    designParams: {
      preset: 'cavity',
      spanX: 140,
      spanY: 104,
      archHeight: 28,
      waveAmplitude: 9,
      twistDeg: 10,
      thicknessMm: 14,
      uDivisions: 36,
      vDivisions: 36,
      ribCountU: 3,
      ribCountV: 3,
      ribHeightMm: 9,
      attractorStrength: 0,
    },
    camSettings: {
      machineType: 'resin-sla',
      strategy: 'contour',
      toolId: 'tool-ball-4',
      stepoverPct: 18,
      stepdownMm: 0.4,
      stockMarginMm: 0.05,
      safeZMm: 20,
      cutSpeedMultiplier: 1.1,
      postFormat: 'sla-resin',
    },
    feaSettings: {
      loadNewtons: 1200,
      supportMode: 'edge-clamped',
      loadPattern: 'uniform-pressure',
      targetSafetyFactor: 2.2,
    },
    materialFinish: 'glass',
    displayMode: 'component-pbr',
    showMachine: false,
    showToolpath: false,
    buildImportedModel: () => buildResinSlaMicrofluidicMoldModel(),
  },
];
